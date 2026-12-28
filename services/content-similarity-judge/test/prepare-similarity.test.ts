/** Exercise prepared file handoff, fit and outstanding repair dates without a model. */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { COUNCIL_FILE_VERSION, type CouncilCell } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { stringify } from "csv-stringify/sync";
import { ClusterDrawResult, ClusterDrawRequest } from "../src/declare-cluster-draw";
import { loadSimilarityPreparation, readClusterDrawPlan, requireClusterPlanningFit, type CouncilLedgerRead } from "../src/prepare-similarity";
import { readClusterDrawDay, readClusterDrawWindow } from "../src/read-cluster-draw-corpus";
import { DRAW_COLUMNS, readPairCsv, readPreparedPairs, similaritySlots } from "../src/read-prepared-pairs";
import { SIMILARITY_JUDGE_ID } from "../src/declare-similarity-shard";
import { renderClusterDraw } from "../src/render-cluster-draw";

const configRoot = join(import.meta.dir, "../../../config");
const date = "2026-12-05";
const cell: CouncilCell = {
  date, attempt: 2, run_id: "2026-12-07-1000", git_sha: "c".repeat(40), judge_id: SIMILARITY_JUDGE_ID, shard: 0, shards: 3,
};
const at = `${date}T00:00:00Z`;
const url = (story: string) => `https://paper.example/${story}`;
const sha = (text: string) => measureBytes(Buffer.from(text)).sha256;
const addresses = (left: string, right: string) => [sha(url(left)), sha(url(right))].sort().join("");
const pairKey = (left: string, right: string) => sha(addresses(left, right));
const item = (ordinal: number, story: string, title: string, published_at: string | null = at, summary = `Reporting about ${story}.`) =>
  ({ item_id: `world-${String(ordinal).padStart(2, "0")}`, title, summary, published_at, vertical: "world",
    source_url: url(story), source_id: story, source_name: story, band: "high", rank_score: 1, introduced_by_run: 1 });

async function write(path: string, contents: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
}
async function writeDay(
  root: string, date: string, entries: (Omit<ReturnType<typeof item>, "vertical"> & { vertical?: string | null })[],
) {
  await write(join(root, "frontend", "public", "digest", ...date.split("-"), "digest.json"), JSON.stringify({
    date, items: entries, embeddings: null,
  }));
}

test("a vectorless window renders the cluster's admitted draw and a rebuilt receipt cannot swap shards", async () => {
  const root = await mkdtemp(join(tmpdir(), "similarity-draw-"));
  const read: CouncilLedgerRead = async () => ({ rows: [], complete: true });
  try {
    const corpus = join(root, "frontend", "public", "digest");
    const current = "article-0123456789abcdef";
    await writeDay(root, date, [
      { ...item(1, "harbor-one", "Harbor opens"), item_id: current, vertical: null },
      item(2, "harbor-two", "Harbor opens"),
      item(3, "riverside", "Flood barriers installed", null),
      item(4, "placeholder", "Pending", at, "!!!"),
    ]);
    await writeDay(root, "2026-12-04", [
      { ...item(1, "duplicate", "A repeated placement", "2026-12-04T12:00:00Z"), item_id: current, vertical: null },
      item(5, "storm", "Storm approaches", "2026-12-04T14:00:00Z"),
    ]);
    await write(join(corpus, "2026", "12", "03", "digest.json"), "not in this window");

    const { date: day, run_id, attempt } = cell;
    const key = { date: day, run_id, attempt };
    const window = await readClusterDrawWindow(corpus, (await readClusterDrawDay(corpus, date))!, 36);
    const request = ClusterDrawRequest.parse({ ...key, ...window, lower_threshold: 0.7, gaps: [] });
    expect(request.cutoff).toBe(`${date}T23:59:59Z`);
    expect(request.articles[0]!.article).not.toHaveProperty("vertical");
    expect(request.articles.map(one => [one.day, one.article.source_url])).toEqual([
      [date, url("harbor-one")], [date, url("harbor-two")], [date, url("riverside")], [date, url("placeholder")],
      ["2026-12-04", url("storm")],
    ]);
    const result = ClusterDrawResult.parse({
      version: "2026-12-06", recipe: {
        recipe_sha256: "a".repeat(64), score_sha256: "e".repeat(64), encoder: {
          model_id: "google/embeddinggemma-2", revision: "b".repeat(40), preset_sha256: "c".repeat(64),
          runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 8192,
        },
      },
      histogram: { stamp: "a".repeat(64), edges: [-1, 0.75, 1], counts: [2, 1] },
      sampling: {
        ...key, version: "2026-11-29", merge_floor: 0.85, lower_threshold: 0.7, lower_anchor: 0.7,
        half_width: 0.06, pair_budget: 150, feedback_source: null, slices: [
          { bucket: "fully_dissimilar", low: -1, high: 0.64 }, { bucket: "lower_thin", low: 0.64, high: 0.76 },
          { bucket: "middle_coarse", low: 0.76, high: 0.79 }, { bucket: "upper_thin", low: 0.79, high: 0.91 },
          { bucket: "fully_similar", low: 0.91, high: 1 },
        ],
      },
      pairs: [
        { left: current, right: "world-05", cosine: 0.1, headline: false, score: 0.1, rescaled_score: 0.12,
          bucket: "fully_dissimilar", slice_low: -1, slice_high: 0.64,
          slice_pairs_available: 2, slice_pairs_judged: 2, slice_rank: 0, deal_index: 0 },
        { left: "world-02", right: current, cosine: 0.9, headline: true, score: 1, rescaled_score: 1,
          bucket: "fully_similar", slice_low: 0.91, slice_high: 1,
          slice_pairs_available: 1, slice_pairs_judged: 1, slice_rank: 0, deal_index: 2 },
        { left: "world-02", right: "world-05", cosine: 0.3, headline: false, score: 0.3,
          bucket: "fully_dissimilar", slice_low: -1, slice_high: 0.64,
          slice_pairs_available: 2, slice_pairs_judged: 2, slice_rank: 1, deal_index: 1 },
      ],
      feedback_outcomes: [], skips: [{ item_id: "world-04", role: "full", code: "EMPTY_TEXT" },
        { item_id: "world-03", role: "full", code: "MISSING_TIME" }],
    });

    const original = { request, key, result, cell, trial: true, cosineWeight: 1,
      versions: '{"judges/content-similarity-judge.json":"2026-12-05"}', feedback: undefined };
    const { ready, files } = renderClusterDraw(original);
    const slots = similaritySlots(cell, true);
    expect(ready).toBe(true);
    expect(files.map(file => file.path)).toEqual([slots.draw, slots.pool, slots.sampling]);
    const rows = readPairCsv(files[0]!.bytes);
    expect(rows.map(row => [row.pair_key, row.work_part_index])).toEqual([
      [pairKey("harbor-one", "storm"), "0"], [pairKey("harbor-one", "harbor-two"), "2"], [pairKey("harbor-two", "storm"), "1"],
    ]);
    const headline = rows.find(row => row.pair_key === pairKey("harbor-one", "harbor-two"));
    expect(headline?.headline).toBe("True");
    expect(headline?.similarity_score).toBe("1.0");
    expect(rows.map(row => row.rescaled_score)).toEqual(["0.12", "1.0", ""]);
    const pool = JSON.parse(files[1]!.bytes.toString("utf8"));
    expect(pool.histogram).toEqual(result.histogram);
    expect(() => renderClusterDraw({ ...original, result: { ...result, pairs: [
      { ...result.pairs[0]!, deal_index: cell.shards }, ...result.pairs.slice(1),
    ] } })).toThrow("provenance");

    const destination = join(root, COUNCIL_DIRECTORY, slots.invocation);
    const publish = async (payloads: typeof files) => {
      for (const { path, bytes } of payloads) await write(join(destination, path), bytes);
      const { shard: _shard, ...invocation } = cell;
      const bytes = Buffer.from(JSON.stringify({ ...invocation, version: COUNCIL_FILE_VERSION, state: "ready",
        files: payloads.map(({ path, bytes }) => ({ path, ...measureBytes(bytes) })) }));
      await write(join(destination, slots.receipt), bytes);
      return measureBytes(bytes).sha256;
    };
    const receiptSha = await publish(files);
    const sharded = await Promise.all([0, 1, 2].map(shard => readPreparedPairs(root, { ...cell, shard }, true, receiptSha)));
    expect(sharded.flatMap(shard => shard.rows).map(row => row.pair_key).sort()).toEqual(rows.map(row => row.pair_key).sort());
    const changed = rows.map((row, index) => index === 1
      ? { ...row, work_part_index: String((Number(row.work_part_index) + 1) % cell.shards) } : row);
    const bytes = Buffer.from(stringify(changed, { columns: [...DRAW_COLUMNS], header: true, record_delimiter: "\n" }));
    const substituted = await publish([{ path: slots.draw, bytes }, ...files.slice(1)]);
    await expect(readPreparedPairs(root, cell, true, substituted)).rejects.toThrow("invalid slice-dealt shard assignment");
    const wrongAttempt = Buffer.from(JSON.stringify({ ...JSON.parse(files[2]!.bytes.toString("utf8")), attempt: cell.attempt + 1 }));
    const wrongDeclaration = await publish([...files.slice(0, 2), { path: slots.sampling, bytes: wrongAttempt }]);
    await expect(readPreparedPairs(root, cell, true, wrongDeclaration)).rejects.toThrow("different attempt");
    const legacyReceipt = await publish([{ path: slots.legacy, bytes }]);
    expect((await readPreparedPairs(root, cell, true, legacyReceipt)).total).toBe(rows.length);

    const quiet = { ...cell, date: "2026-12-06" };
    const service = await loadSimilarityPreparation(root, configRoot, read, result.sampling.pair_budget);
    const missing = await service.prepare({ cell: quiet, trial: false, signal: new AbortController().signal,
      connect: () => Promise.reject(new Error("No digest does not open an encoder")) });
    expect(missing.ready).toBe(false);
    expect(missing.files.map(file => file.path)).toEqual([similaritySlots(quiet, false).draw]);
    expect(readPairCsv(missing.files[0]!.bytes)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("repairs newest unfiled dates without retrying a quiet day already repaired in raw storage", async () => {
  const stored = (date: string) => ({ date, run_id: `${date}-1000`, attempt: 1, row: {
    version: "2026-11-18", date, run_id: `${date}-1000`, work_part_index: 0,
    ...Object.fromEntries(["left_url_key", "right_url_key"].map((field, index) =>
      [field, addresses("alpha", "beta").slice(index * 64, (index + 1) * 64)])),
    pair_key: pairKey("alpha", "beta"), scorer_model: "all-minilm-l6-v2-quantized", cosine_weight: 1,
    similarity_score: 0.1, cosine: 0.1, headline: false, bucket: "fully_dissimilar", slice_low: -1, slice_high: 0.64,
    slice_pairs_available: 8, slice_pairs_judged: 2, slice_pairs_usable: 1, sampling_chance: 0.125,
    lower_threshold_in_force: 0.7, upper_threshold_in_force: 0.85,
  } });
  const compacted = [stored("2026-12-04"), stored("2026-12-05")];
  const postCompaction = [stored("2026-12-03")];
  const read: CouncilLedgerRead = async (ledger, dates, options) => {
    if (ledger !== "pair-verdicts") throw new Error("Scheduling must only read pair verdicts");
    return { complete: true, rows: (options?.rawOnly ? postCompaction : compacted).filter(row => dates.includes(row.date)) };
  };
  const plan = await readClusterDrawPlan(join(configRoot, ".."), configRoot);
  const service = await loadSimilarityPreparation(".", configRoot, read, plan.pairBudget);
  expect(() => service.checkFit(1, 300)).toThrow("known-answer pairs");
  expect(() => requireClusterPlanningFit(plan, 2, 20)).toThrow("planning job that also needs setup");
  expect(await service.schedule({ anchor_date: date, window: [
    "2026-12-01", "2026-12-04", "2026-12-02", date, "2026-12-03",
  ], max_dates: 2, max_older_dates: 3, shards: 8, shard_seconds: 18_300 })).toEqual([date, "2026-12-02"]);
});
