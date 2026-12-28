/** Which dormant event, if any, does a new story cluster bring back, by its signature and then its cold anchors? */
import { monthOf, monthsBefore } from "./age-cold-months";
import type { GraphClient } from "./call-graph-api";
import type { StateClient } from "./call-state-api";
import type { VectorClient } from "./call-vector-api";
import { meanDirection } from "./compare-vectors";
import { countSharedNames, type Name } from "./count-shared-names";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree, TreeEvent } from "./declare-topic-tree";
import { AnchorRowSchema, SignatureRowSchema, type SignatureRow } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";
import { joinStoryCluster, type CandidateScore, type JoinPolicy } from "./join-story-cluster";
import type { HoldsEdition } from "./keep-editions-apart";
import { decodeEventNode, type Membership } from "./map-tree-records";
import type { RunVectors } from "./hold-run-vectors";
import type { Encode } from "./read-tree-vectors";
import { documentText } from "./read-story-document";
import type { ChangeLog } from "./record-graph-changes";
import type { SplitTerms } from "./split-story-terms";
import { listTopWords } from "./write-event-signatures";

// The store refuses a longer search text.
const MAX_SEARCH_CHARS = 10_000;

export type ColdCluster = {
  id: string;
  story_ids: readonly string[];
  centroid: readonly number[];
  /** The mean of its stories' topic vectors, which the event takes until more arrive. */
  topic: readonly number[];
  names: readonly Name[];
  /** Its central story's headline and summary. */
  text: string;
};

/** Brings the event back into the tree when it passes the join rule, and answers its score. */
export type RecoverEvent = (cluster: ColdCluster) => Promise<CandidateScore | null>;

type ColdVectors = { founder: number[]; recent_centroid: number[] };

export function createEventRecovery(input: {
  tree: TopicTree;
  run: RunVectors;
  changes: ChangeLog;
  policy: JoinPolicy;
  vectors: Pick<VectorClient, "search" | "read" | "remove">;
  graph: Pick<GraphClient, "readNodes" | "upsertNodes">;
  state: Pick<StateClient, "load">;
  /** The loaded snapshot's directory, which cold months download into. */
  directory: string;
  encode: Encode;
  eventPrefix: string;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  split: SplitTerms;
  settings: Pick<TreeSettings, "retrieval_candidates" | "recovery_rule_names" | "signature_terms" | "anchor_months">;
  now: string;
  /** Filled with each recovered event's parent edge, which the graph holds already. */
  memberships: Map<string, Membership>;
  holdsEdition: HoldsEdition;
}): RecoverEvent {
  const { tree, vectors, graph, settings } = input;
  const loaded = new Set<string>();
  const oldestKept = monthsBefore(monthOf(input.now), settings.anchor_months);

  async function readAnchors(rows: readonly SignatureRow[]): Promise<Map<string, ColdVectors>> {
    const months = [...new Set(rows.map(row => row.cold_month))].filter(month => month >= oldestKept).sort();
    const unloaded = months.filter(month => !loaded.has(month));
    if (unloaded.length > 0) {
      await input.state.load({ allow_empty_start: false, directory: input.directory, cold_months: unloaded });
      for (const month of unloaded) loaded.add(month);
    }
    const anchors = new Map<string, ColdVectors>();
    for (const month of months) {
      const ids = rows.filter(row => row.cold_month === month).map(row => row.event_id);
      for (const row of await vectors.read("anchors", ids, month)) {
        const anchor = AnchorRowSchema.parse(row);
        anchors.set(anchor.event_id, anchor);
      }
    }
    return anchors;
  }

  /** A match older than the cold months kept, or of another recipe, is checked against its founding story again. */
  async function embedFounders(rows: readonly SignatureRow[]): Promise<Map<string, ColdVectors>> {
    if (rows.length === 0) return new Map();
    const days = [...new Set(rows.map(row => row.founder_day))].sort();
    const published = new Map((await input.readDays(days)).map(story => [story.story_id, story]));
    const found = rows.flatMap(row => {
      const story = published.get(row.founder_story_id);
      return story === undefined ? [] : [{ row, text: documentText(story) }];
    });
    const embedded = await input.encode(found.map(({ text }) => input.eventPrefix + text));
    return new Map(found.flatMap(({ row }, at) => {
      const founder = embedded[at];
      return founder ? [[row.event_id, { founder, recent_centroid: meanDirection([founder]) }] as const] : [];
    }));
  }

  /** The signature hits still dormant, with their stubs; a hit whose stub is gone names nothing any more. */
  async function searchSignatures(cluster: ColdCluster) {
    const words = listTopWords([cluster.text], input.split, settings.signature_terms);
    const query = [...cluster.names.map(name => name[0]!), ...words].join(" ").slice(0, MAX_SEARCH_CHARS);
    if (query === "") return [];
    const hits = await vectors.search({ table: "signatures", text: query, limit: settings.retrieval_candidates });
    const ids = hits.map(hit => hit.id).filter(id => !tree.events.has(id));
    if (ids.length === 0) return [];
    const { nodes, edges } = await graph.readNodes(ids);
    const stubs = new Map(nodes.filter(node => node.retired_at !== null).map(node => [node.id, node]));
    const gone = ids.filter(id => !stubs.has(id));
    if (gone.length > 0) await vectors.remove("signatures", gone);
    const parents = new Map(edges.map(edge => [edge.source_id, edge]));
    return (await vectors.read("signatures", ids.filter(id => stubs.has(id)))).map(row => {
      const signature = SignatureRowSchema.parse(row);
      const stub = stubs.get(signature.event_id)!;
      return { signature, stub, event: decodeEventNode(stub, parents.get(signature.event_id)) };
    });
  }

  const ruleNames = (event: TreeEvent) => event.names.slice(0, settings.recovery_rule_names).map(([name]) => [name]);

  return async cluster => {
    // Events sharing no name stay dormant, so only the months the others name are downloaded.
    const named = (await searchSignatures(cluster)).filter(({ event }) => cluster.names.length === 0
      || event.names.length === 0 || countSharedNames(cluster.names, event.names.map(([name]) => [name])) > 0);
    const matches: typeof named = [];
    for (const match of named) {
      const event = { ...match.event, founder_day: match.signature.founder_day };
      if (!await input.holdsEdition(cluster.story_ids, event)) matches.push(match);
    }
    if (matches.length === 0) return null;
    const anchors = await readAnchors(matches.map(match => match.signature));
    const embedded = await embedFounders(matches.map(match => match.signature).filter(row => !anchors.has(row.event_id)));
    const candidates = matches.flatMap(({ event }) => {
      const cold = anchors.get(event.id) ?? embedded.get(event.id);
      return cold === undefined ? [] : [{
        event_id: event.id, founder: cold.founder, sum: cold.recent_centroid,
        recent: [{ vector: cold.recent_centroid, names: ruleNames(event), mean: true as const }],
      }];
    });
    const { joined } = joinStoryCluster(cluster, candidates, input.policy);
    if (joined === null) return null;
    const { event, stub, signature } = matches.find(match => match.event.id === joined.event_id)!;
    const cold = candidates.find(candidate => candidate.event_id === joined.event_id)!;
    // Back before anything hangs from it: the graph refuses a live member under a stub.
    await graph.upsertNodes([{ ...stub, retired_at: null, cold_month: null }]);
    if (!tree.stories.has(event.founder_story_id)) event.founder_day = signature.founder_day;
    tree.events.set(event.id, event);
    if (event.topic_id !== null) input.memberships.set(event.id, { target_id: event.topic_id, weight: event.topic_weight });
    // The founder never moves, and the cold centroid counts as one earlier contribution.
    input.run.setEvent(tree, event.id, {
      vectors: { founder: [...cold.founder], recent: [], sum: [...cold.sum], count: 1, topic: [...cluster.topic] },
      recent: [], names: event.names,
    });
    await vectors.remove("signatures", [event.id]);
    input.changes.record({
      op: "recover", level: "event", subject_id: event.id, to_ids: [cluster.id], weight: joined.similarity,
      evidence: {
        cold_month: signature.cold_month, compared_with: anchors.has(event.id) ? "anchor" : "founding story",
        founder_similarity: joined.founder_similarity, shared_names: joined.shared_names,
      },
      reason: "a dormant event's signature matched and passed the join rule",
    });
    return joined;
  };
}
