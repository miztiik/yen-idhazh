/** Which rows match a search, ranked by meaning, by words or by both? */
import { MatchQuery, type rerankers } from "@lancedb/lancedb";
import { allOf, filterPredicate, partitionIs } from "./build-row-filter";
import { vectorValueSchema } from "./declare-table-schema";
import type { Row } from "./declare-table-schema";
import {
  VECTOR_CONTRACT_VERSION, type SearchVectorRowsRequest, type SearchVectorRowsResult,
} from "./declare-vector-contracts";
import { arrow } from "./load-arrow-library";
import { selectTable, staleParts, type VectorStore } from "./open-vector-store";
import { refuseRequest } from "./refuse-vector-request";

type ChannelHit = { id: string; rowid: bigint; value: number };
type Scores = SearchVectorRowsResult["hits"][number]["scores"];
type Ranked = { id: string; scores: Scores; order: number[] };

const byValue = (direction: 1 | -1) => (left: ChannelHit, right: ChannelHit) =>
  direction * (left.value - right.value) || left.id.localeCompare(right.id);

async function fuse(
  reranker: rerankers.RRFReranker, text: string, vector: readonly ChannelHit[], words: readonly ChannelHit[],
): Promise<Map<bigint, number>> {
  if (vector.length + words.length === 0) return new Map();
  const schema = new arrow.Schema([new arrow.Field("_rowid", new arrow.Uint64(), false)]);
  const batch = (hits: readonly ChannelHit[]) => new arrow.RecordBatch(schema, arrow.makeData({
    type: new arrow.Struct(schema.fields), length: hits.length, children: [arrow.makeData({
      type: new arrow.Uint64(), length: hits.length, data: BigUint64Array.from(hits.map(hit => hit.rowid)),
    })],
  }));
  const fused = await reranker.rerankHybrid(text, batch(vector), batch(words));
  const ids = fused.getChild("_rowid")!;
  const scores = fused.getChild("_relevance_score")!;
  return new Map(Array.from({ length: fused.numRows }, (_, index) => [ids.get(index) as bigint, Number(scores.get(index))]));
}

async function rank(
  store: VectorStore, text: string | null, vector: ChannelHit[] | null, words: ChannelHit[] | null,
): Promise<Ranked[]> {
  vector?.sort(byValue(1));
  words?.sort(byValue(-1));
  if (vector === null || words === null) {
    const channel = vector ?? words!;
    return channel.map((hit, index) => ({
      id: hit.id, order: [index],
      scores: { fused: null, distance: vector ? hit.value : null, text: words ? hit.value : null },
    }));
  }
  const fused = await fuse(store.reranker, text!, vector, words);
  const byRowid = new Map<bigint, Ranked>();
  for (const [channel, hits] of [[0, vector], [1, words]] as const) {
    hits.forEach((hit, index) => {
      const entry = byRowid.get(hit.rowid) ?? {
        id: hit.id, scores: { fused: fused.get(hit.rowid)!, distance: null, text: null },
        order: [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
      };
      entry.order[channel] = index;
      entry.scores[channel === 0 ? "distance" : "text"] = hit.value;
      byRowid.set(hit.rowid, entry);
    });
  }
  // Equal fused scores order by the vector rank, then the text rank.
  return [...byRowid.values()].sort((left, right) => right.scores.fused! - left.scores.fused!
    || left.order[0]! - right.order[0]! || left.order[1]! - right.order[1]! || left.id.localeCompare(right.id));
}

export async function searchVectorRows(store: VectorStore, request: SearchVectorRowsRequest): Promise<SearchVectorRowsResult> {
  const table = await selectTable(store, request.table, request.month);
  const { spec, lance } = table;
  const { column, vector, text, limit } = request;
  if (limit > store.config.max_search_limit) refuseRequest(`limit: more than ${store.config.max_search_limit}`);
  if (column !== null) {
    if (!spec.columns.some(declared => declared.name === column && declared.type.startsWith("vector"))) {
      refuseRequest("column: not a vector column of this table");
    }
    if (!vectorValueSchema(store.recipe.dimensions).safeParse(vector).success) {
      refuseRequest(`vector: needs ${store.recipe.dimensions} numbers, not all zero`);
    }
  }
  if (text !== null && spec.full_text === null) refuseRequest("text: this table is searched by vector only");
  const predicate = allOf([
    request.month === null ? null : partitionIs(request.month),
    ...request.filter.map(filter => filterPredicate(spec, filter)),
  ]);
  const hits = (rows: Row[], score: "_distance" | "_score"): ChannelHit[] =>
    rows.map(row => ({ id: row[spec.key] as string, rowid: row._rowid as bigint, value: Number(row[score]) }));
  const searchMeaning = async () => {
    if (lance === null) return [];
    const query = lance.vectorSearch(vector!).column(column!).distanceType("cosine").limit(limit)
      .select([spec.key, "_distance"]).withRowId();
    return hits(await (predicate === null ? query : query.where(predicate)).toArray(), "_distance");
  };
  const searchWords = async () => {
    if (lance === null) return [];
    // A match query reads the words; a plain string would be parsed for operators and phrases.
    const query = lance.query().fullTextSearch(new MatchQuery(text!, spec.full_text!)).limit(limit)
      .select([spec.key, "_score"]).withRowId();
    return hits(await (predicate === null ? query : query.where(predicate)).toArray(), "_score");
  };
  const [meaning, words] = await Promise.all([
    column === null ? null : searchMeaning(),
    text === null ? null : searchWords(),
  ]);
  const ranked = await rank(store, text, meaning, words);
  return {
    version: VECTOR_CONTRACT_VERSION,
    hits: ranked.slice(0, limit).map(({ id, scores }, index) => ({ id, rank: index + 1, scores })),
    stale: staleParts(table, request.month),
  };
}
