/** Which topics does one run merge or split, once enough runs agree? */
import type { GraphAlias, GraphProposal } from "@idhazh/store-graph/contracts";
import {
  countTopicNames, mergeTopics, settleTopics, splitTopic, type TopicMoves, type TopicSplit,
} from "./apply-topic-revisions";
import type { GraphClient } from "./call-graph-api";
import type { VectorClient } from "./call-vector-api";
import { clusterStoryVectors } from "./cluster-story-vectors";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeEvent } from "./declare-topic-tree";
import type { IntruderResult } from "./declare-tree-stage-contracts";
import { EventRowSchema } from "./declare-tree-records";
import { findDuplicateTopics, weighTopicNames } from "./find-duplicate-topics";
import { connectedSets } from "./read-labelled-pairs";
import { reduceStoryVectors } from "./reduce-story-vectors";
import { listShownEvents } from "./revise-event-tree";

export type TopicRevisionInput = Omit<TopicMoves, "vectorOf" | "settings"> & {
  vectors: Pick<VectorClient, "read">;
  graph: Pick<GraphClient, "writeProposals">;
  window: { from: string; to: string };
  runId: string;
  settings: Pick<TrackTopicsSettings, "topics" | "cadence" | "tree">;
  /** The judge's trusted answers to odd-one-out questions about topics. */
  intruder: readonly IntruderResult[];
  signal: AbortSignal;
};

export type TopicRevisionOutcome = {
  aliases: GraphAlias[];
  checked: number;
  proposed: { merges: number; splits: number };
  merged: number;
  created: number;
  renamed: string[];
};

const keyOf = (kind: GraphProposal["kind"], ids: readonly string[]) => `${kind} ${[...ids].sort().join(" ")}`;

/** The judge found the odd one out too rarely, over questions most of whose events are still in the topic. */
function missesIntruder(input: TopicRevisionInput, topicId: string): boolean {
  let readings = 0, found = 0;
  for (const result of input.intruder) {
    const held = result.member_event_ids.filter(id => input.tree.events.get(id)?.topic_id === topicId).length;
    if (held * 2 <= result.member_event_ids.length) continue;
    readings += result.readings;
    found += result.found;
  }
  const { intruder_min_readings: needed, intruder_accuracy_floor: floor } = input.settings.tree;
  return readings >= needed && found < floor * readings;
}

/**
 * The parts of a topic whose events the topic method groups apart, from the same projection and HDBSCAN settings as a
 * fit. The largest part keeps the topic, with the events no group claimed.
 */
async function findTopicSplits(
  input: TopicRevisionInput, topicId: string, events: readonly TreeEvent[], vectorOf: TopicMoves["vectorOf"],
): Promise<TopicSplit[]> {
  const { settings, signal } = input;
  const held = events.filter(event => vectorOf.has(event.id));
  if (held.length < 2 * settings.topics.hdbscan.min_cluster_size) return [];
  const reduced = await reduceStoryVectors(held.map(event => vectorOf.get(event.id)!), settings.topics.umap, signal);
  const { labels } = clusterStoryVectors(reduced, settings.topics.hdbscan);
  const groups = [...new Set(labels.filter(label => label >= 0))].map(label => held
    .filter((_, row) => labels[row] === label)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)));
  if (groups.length < 2) return [];
  groups.sort((a, b) => b.length - a.length || a[0]!.created_at.localeCompare(b[0]!.created_at)
    || a[0]!.id.localeCompare(b[0]!.id));
  return groups.slice(1).map(group =>
    ({ topic_id: topicId, anchor_id: group[0]!.id, event_ids: group.map(event => event.id).sort() }));
}

export async function reviseTopicTree(input: TopicRevisionInput): Promise<TopicRevisionOutcome> {
  const { tree, settings, runId, graph } = input;
  const members = new Map<string, TreeEvent[]>();
  for (const event of tree.events.values()) {
    if (event.topic_id !== null) members.set(event.topic_id, [...members.get(event.topic_id) ?? [], event]);
  }
  const rows = await input.vectors.read("events", [...members.values()].flat().map(event => event.id).sort());
  const vectorOf = new Map(rows.map(row => {
    const { event_id, topic } = EventRowSchema.parse(row);
    return [event_id, topic];
  }));
  const shown = listShownEvents(tree, input.window);
  const ids = [...members.keys()].sort();
  const checked = ids.filter(id => members.get(id)!.some(event => shown.has(event.id)));
  const checkedSet = new Set(checked);

  const terms = weighTopicNames(ids.map(id => countTopicNames(members.get(id)!)), settings.tree.topic_term_count,
    settings.topics.ctfidf);
  const merges = findDuplicateTopics(ids.map((id, at) =>
    ({ id, centroid: tree.topics.get(id)!.centroid, terms: terms[at]!.map(word => word.term) })),
    settings.tree.topic_shared_terms).filter(([a, b]) => checkedSet.has(a) || checkedSet.has(b));
  const splits: TopicSplit[] = [];
  for (const id of checked.filter(topic => missesIntruder(input, topic))) {
    splits.push(...await findTopicSplits(input, id, members.get(id)!, vectorOf));
  }

  const proposed = await graph.writeProposals(runId, [
    ...splits.map(split => ({ kind: "split" as const, node_ids: [split.topic_id, split.anchor_id] })),
    ...merges.map(pair => ({ kind: "merge" as const, node_ids: pair })),
  ], checked);
  const needed = settings.tree.merge_split_agreeing_runs;
  const agreed = new Set(proposed.filter(proposal => proposal.agreeing_runs >= needed)
    .map(proposal => keyOf(proposal.kind, proposal.node_ids)));

  const moves: TopicMoves = { ...input, vectorOf, settings };
  const changed = new Set<string>();
  const created = new Set<string>();
  for (const split of splits.filter(one => agreed.has(keyOf("split", [one.topic_id, one.anchor_id])))) {
    const id = splitTopic(moves, split, { agreeing_runs: needed });
    created.add(id);
    changed.add(id).add(split.topic_id);
  }
  const aliases: GraphAlias[] = [];
  const sets = connectedSets(merges.filter(pair => agreed.has(keyOf("merge", pair))).map(([a, b]) => ({ a, b })));
  for (const set of sets.map(held => held.sort()).sort((a, b) => a[0]!.localeCompare(b[0]!))) {
    const merged = mergeTopics(moves, set, { agreeing_runs: needed });
    aliases.push(...merged.aliases);
    changed.add(merged.heir);
  }
  const renamed = changed.size > 0 ? settleTopics(moves, changed, created) : [];
  return {
    aliases, checked: checked.length, proposed: { merges: merges.length, splits: splits.length },
    merged: aliases.length, created: created.size, renamed,
  };
}
