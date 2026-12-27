/** How do the story-cluster service's merges and splits move stories, clusters and events in the tree? */
import type { GraphAlias } from "@idhazh/store-graph/contracts";
import { addCluster, placeStory, removeCluster, type TopicTree, type TreeStory } from "./declare-topic-tree";
import type { Story } from "./declare-topic-contracts";
import type { RunVectors } from "./hold-run-vectors";
import type { ArrivingStory } from "./link-cluster-events";
import type { ReadTreeVectors } from "./read-tree-vectors";
import type { ChangeLog } from "./record-graph-changes";

export type ClusterMoves = {
  /** Stories moved to a cluster the tree does not hold yet; the linker places them. */
  arrivals: ArrivingStory[];
  aliases: GraphAlias[];
  /** Emptied cluster -> its event and the cluster that took most of its stories. */
  emptied: { cluster_id: string; event_id: string; heir_id: string; stories: number }[];
  /** Events whose members changed, so their vectors are rebuilt. */
  touched: Set<string>;
};

const mostFirst = (counts: ReadonlyMap<string, number>) =>
  [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

export async function applyClusterMoves(input: {
  tree: TopicTree;
  run: RunVectors;
  changes: ChangeLog;
  /** Story ID -> the cluster it belongs to now, for stories the tree holds in another. */
  destinations: ReadonlyMap<string, string>;
  readVectors: ReadTreeVectors;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  now: string;
}): Promise<ClusterMoves> {
  const { tree, run, changes, destinations } = input;
  const moves = [...destinations].map(([id, to]) => ({ story: tree.stories.get(id)!, to }))
    .sort((a, b) => a.story.id.localeCompare(b.story.id));
  const leaving = new Map<string, Map<string, number>>();
  for (const { story, to } of moves) {
    const counts = leaving.get(story.cluster_id) ?? new Map<string, number>();
    counts.set(to, (counts.get(to) ?? 0) + 1);
    leaving.set(story.cluster_id, counts);
  }
  const emptied = [...leaving]
    .map(([id, counts]) => ({ cluster: tree.clusters.get(id)!, counts }))
    .filter(({ cluster, counts }) => cluster.story_ids.size === [...counts.values()].reduce((sum, value) => sum + value, 0))
    .map(({ cluster, counts }) => ({ cluster, heir: mostFirst(counts)[0]![0] }))
    .sort((a, b) => b.cluster.story_ids.size - a.cluster.story_ids.size
      || a.cluster.created_at.localeCompare(b.cluster.created_at) || a.cluster.id.localeCompare(b.cluster.id));
  const result: ClusterMoves = { arrivals: [], aliases: [], emptied: [], touched: new Set() };

  // A cluster the tree has not seen that takes over a whole one keeps its place: the service renamed it.
  for (const { cluster, heir } of emptied) {
    if (tree.clusters.has(heir)) continue;
    addCluster(tree, {
      id: heir, event_id: cluster.event_id, name: cluster.name, created_at: cluster.created_at,
      last_report_at: cluster.last_report_at, contributions: cluster.contributions, weight: cluster.weight,
    });
    const mean = await run.meanOf(cluster.id);
    if (mean !== undefined) run.setCluster(heir, mean);
  }

  const arriving = moves.filter(({ to }) => !tree.clusters.has(to));
  if (arriving.length > 0) {
    const stories = arriving.map(row => row.story);
    const [marks, vectors, published] = [
      await run.marksOf(tree, stories.map(story => story.id)),
      await input.readVectors(stories),
      new Map((await input.readDays([...new Set(stories.map(story => story.day))].sort()))
        .map(story => [story.story_id, story])),
    ];
    arriving.forEach(({ story, to }, index) => {
      const found = vectors.get(story.id);
      const title = published.get(story.id)?.title;
      // Without its text a story cannot be placed, so it stays where it was.
      if (found === undefined || title === undefined) return;
      const { contributes: _contributes, ...held } = story;
      result.arrivals.push({ ...held, cluster_id: to, title, ...found, mark: marks[index]! });
    });
  }
  const placedLater = new Set(result.arrivals.map(story => story.id));
  const moved: { story_id: string; from: string; to: string }[] = [];

  for (const { story, to } of moves) {
    const from = story.cluster_id;
    if (!tree.clusters.has(to) && !placedLater.has(story.id)) continue;
    result.touched.add(tree.clusters.get(from)!.event_id);
    if (placedLater.has(story.id)) {
      tree.clusters.get(from)!.story_ids.delete(story.id);
      tree.stories.delete(story.id);
    } else {
      placeStory(tree, { ...story, cluster_id: to } satisfies TreeStory);
      result.touched.add(tree.clusters.get(to)!.event_id);
    }
    moved.push({ story_id: story.id, from, to });
  }

  for (const { cluster, heir } of emptied) {
    // A story that could not be read keeps its cluster alive.
    if (cluster.story_ids.size > 0) continue;
    result.emptied.push({
      cluster_id: cluster.id, event_id: cluster.event_id, heir_id: heir,
      stories: leaving.get(cluster.id)!.get(heir)!,
    });
    result.touched.add(cluster.event_id);
    result.aliases.push({ old_id: cluster.id, new_id: heir, created_at: input.now });
    const event = tree.events.get(cluster.event_id)!;
    if (event.founder_cluster_id === cluster.id && tree.clusters.get(heir)!.event_id === event.id) {
      event.founder_cluster_id = heir;
    }
    removeCluster(tree, cluster.id);
    run.removeCluster(cluster.id);
    changes.record({
      op: "merge", level: "story_cluster", subject_id: heir, from_ids: [cluster.id], to_ids: [heir],
      reason: "its stories moved to another story cluster",
    });
  }
  // A removed cluster's merge record already covers where its stories went.
  for (const { story_id, from, to } of moved.filter(row => tree.clusters.has(row.from))) {
    changes.record({
      op: "reassign", level: "story", subject_id: story_id, from_ids: [from], to_ids: [to],
      reason: "the story-cluster service moved it",
    });
  }
  return result;
}

/** After linking: an event left with no cluster joins the event that took most of its stories. */
export function mergeEmptiedEvents(input: {
  tree: TopicTree;
  run: RunVectors;
  changes: ChangeLog;
  emptied: ClusterMoves["emptied"];
  now: string;
}): GraphAlias[] {
  const { tree, run, changes } = input;
  const heirs = new Map<string, Map<string, number>>();
  for (const { event_id, heir_id, stories } of input.emptied) {
    const event = tree.events.get(event_id);
    if (event === undefined || event.cluster_ids.size > 0) continue;
    const target = tree.clusters.get(heir_id)!.event_id;
    const counts = heirs.get(event_id) ?? new Map<string, number>();
    counts.set(target, (counts.get(target) ?? 0) + stories);
    heirs.set(event_id, counts);
  }
  return [...heirs].sort(([a], [b]) => a.localeCompare(b)).map(([eventId, counts]) => {
    const heir = mostFirst(counts)[0]![0];
    tree.events.delete(eventId);
    run.removeEvent(eventId);
    changes.record({
      op: "merge", level: "event", subject_id: heir, from_ids: [eventId], to_ids: [heir],
      reason: "its last story cluster moved",
    });
    return { old_id: eventId, new_id: heir, created_at: input.now };
  });
}
