/** How does an agreed split or merge move story clusters between events and rebuild their vectors? */
import type { GraphAlias } from "@idhazh/store-graph/contracts";
import { idOfNewEvent } from "./allocate-tree-ids";
import { cosine } from "./compare-vectors";
import { byObservation, storiesOfEvent, type TopicTree } from "./declare-topic-tree";
import type { RunVectors } from "./hold-run-vectors";
import type { ReadTreeVectors } from "./read-tree-vectors";
import { rebuildEventVectors } from "./rebuild-event-vectors";
import type { ChangeLog } from "./record-graph-changes";

export type EventMoves = {
  tree: TopicTree;
  run: RunVectors;
  changes: ChangeLog;
  readVectors: ReadTreeVectors;
  recentMembers: number;
  baseSnapshotId: string | null;
  now: string;
  /** The rule that decided these moves, which the moved clusters' weights name. */
  ruleVersion: string;
};

function moveCluster(tree: TopicTree, clusterId: string, eventId: string): void {
  const cluster = tree.clusters.get(clusterId)!;
  tree.events.get(cluster.event_id)!.cluster_ids.delete(clusterId);
  cluster.event_id = eventId;
  tree.events.get(eventId)!.cluster_ids.add(clusterId);
}

const rebuild = (moves: EventMoves, eventId: string, founder: number[] | null) => rebuildEventVectors({
  tree: moves.tree, run: moves.run, eventId, founder, readVectors: moves.readVectors, recentMembers: moves.recentMembers,
});

const lastReport = (tree: TopicTree, eventId: string) =>
  storiesOfEvent(tree, eventId).map(story => story.published_at).sort().at(-1)!;

/** A moved cluster's join weight is its cosine to the centre of the event it moved into. */
async function weighClusters(moves: EventMoves, eventId: string, clusterIds: readonly string[]): Promise<void> {
  const { tree, run, ruleVersion } = moves;
  const founding = tree.events.get(eventId)!.founder_cluster_id;
  const { vectors } = await run.memoryOf(tree, eventId);
  for (const id of clusterIds) {
    const held = id === founding ? undefined : await run.meanOf(id);
    tree.clusters.get(id)!.weight = held === undefined
      ? null : { value: cosine(held.meaning, vectors.sum), version: ruleVersion };
  }
}

/** The leaving clusters start a new event founded by their earliest report; null when that report has no vector. */
export async function splitEvent(
  moves: EventMoves, split: { event_id: string; cluster_ids: readonly string[] }, evidence: Record<string, number>,
): Promise<string | null> {
  const { tree, run } = moves;
  const original = tree.events.get(split.event_id)!;
  const stories = split.cluster_ids.flatMap(id => [...tree.clusters.get(id)!.story_ids])
    .map(id => tree.stories.get(id)!).sort(byObservation);
  const founder = stories[0]!;
  if (!(await moves.readVectors([founder])).has(founder.id) || !await run.holds(original.id)) return null;
  const originalFounder = (await run.memoryOf(tree, original.id)).vectors.founder;
  const id = idOfNewEvent(founder.cluster_id, moves.baseSnapshotId);
  tree.events.set(id, {
    id, topic_id: null, topic_weight: null, name: tree.clusters.get(founder.cluster_id)!.name, state: original.state,
    created_at: founder.created_at, last_report_at: founder.published_at, founder_story_id: founder.id,
    founder_cluster_id: founder.cluster_id, recent: [], names: [], named_after: stories.map(story => story.id).sort(),
    digest_named: false, weighed: false, cluster_ids: new Set(),
  });
  for (const cluster of split.cluster_ids) moveCluster(tree, cluster, id);
  for (const eventId of [id, original.id]) tree.events.get(eventId)!.last_report_at = lastReport(tree, eventId);
  await rebuild(moves, id, null);
  await rebuild(moves, original.id, originalFounder);
  await weighClusters(moves, id, split.cluster_ids);
  moves.changes.record({
    op: "split", level: "event", subject_id: original.id, from_ids: [original.id], to_ids: [id],
    evidence: { story_cluster_ids: [...split.cluster_ids].sort(), ...evidence },
    reason: "these story clusters drifted from the founder",
  });
  return id;
}

/** The event that keeps the ID first, by the heir rule: most reports, then the earliest report, then the ID. */
export function orderByHeir(tree: TopicTree, ids: readonly string[]): string[] {
  const held = new Map(ids.map(id => {
    const stories = storiesOfEvent(tree, id);
    return [id, { size: stories.length, first: stories[0]!.created_at }] as const;
  }));
  return [...ids].sort((a, b) => held.get(b)!.size - held.get(a)!.size
    || held.get(a)!.first.localeCompare(held.get(b)!.first) || a.localeCompare(b));
}

/** Every other event's clusters move to the heir, whose founder stays; null when the heir holds no vectors. */
export async function mergeEvents(
  moves: EventMoves, ids: readonly string[], evidence: Record<string, number>,
): Promise<{ heir: string; aliases: GraphAlias[] } | null> {
  const { tree, run, changes, now } = moves;
  const [heirId, ...absorbed] = orderByHeir(tree, ids);
  if (!await run.holds(heirId!)) return null;
  const founder = (await run.memoryOf(tree, heirId!)).vectors.founder;
  const heir = tree.events.get(heirId!)!;
  const aliases: GraphAlias[] = [];
  const moved: string[] = [];
  for (const id of absorbed) {
    const other = tree.events.get(id)!;
    const clusters = [...other.cluster_ids].sort();
    for (const cluster of clusters) moveCluster(tree, cluster, heir.id);
    if (heir.topic_id === null && other.topic_id !== null) {
      heir.topic_id = other.topic_id;
      heir.topic_weight = null;
    }
    tree.events.delete(id);
    run.removeEvent(id);
    aliases.push({ old_id: id, new_id: heir.id, created_at: now });
    changes.record({
      op: "merge", level: "event", subject_id: heir.id, from_ids: [id], to_ids: [heir.id],
      evidence: { story_cluster_ids: clusters, ...evidence }, reason: "average link put both founders together",
    });
    moved.push(...clusters);
  }
  heir.last_report_at = lastReport(tree, heir.id);
  await rebuild(moves, heir.id, founder);
  await weighClusters(moves, heir.id, moved);
  return { heir: heir.id, aliases };
}
