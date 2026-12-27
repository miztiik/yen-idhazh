/** Which events might an arriving story cluster belong to? */
import type { VectorClient } from "./call-vector-api";
import { cosine } from "./compare-vectors";
import type { TopicTree } from "./declare-topic-tree";
import type { EventVectors } from "./keep-event-vectors";

// The store refuses a longer search text.
const MAX_SEARCH_CHARS = 10_000;

export type ArrivingText = { centroid: readonly number[]; text: string; story_ids: readonly string[] };

/**
 * Hybrid search over the kept weeks of stories, then the events' founder and recent vectors. Events the run created or
 * changed are searched in memory, since their stored rows are not yet written.
 */
export async function findCandidateEvents(input: {
  vectors: Pick<VectorClient, "search">;
  tree: TopicTree;
  changed: ReadonlyMap<string, EventVectors>;
  cluster: ArrivingText;
  limit: number;
}): Promise<string[]> {
  const { vectors, tree, changed, cluster, limit } = input;
  const found = new Set<string>();
  const stories = await vectors.search({
    table: "stories", column: "meaning", vector: cluster.centroid, limit,
    text: cluster.text.slice(0, MAX_SEARCH_CHARS),
    filter: [{ column: "story_id", op: "not_in", values: [...cluster.story_ids] }],
  });
  for (const hit of stories) {
    const story = tree.stories.get(hit.id);
    if (story !== undefined) found.add(tree.clusters.get(story.cluster_id)!.event_id);
  }
  for (const column of ["founder", "recent"]) {
    for (const hit of await vectors.search({ table: "events", column, vector: cluster.centroid, limit })) {
      found.add(hit.id);
    }
  }
  const closest = [...changed]
    .map(([id, event]) => ({
      id, similarity: Math.max(...[event.founder, ...event.recent].map(vector => cosine(cluster.centroid, vector))),
    }))
    .sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id))
    .slice(0, limit);
  for (const { id } of closest) found.add(id);
  return [...found].filter(id => tree.events.has(id)).sort();
}
