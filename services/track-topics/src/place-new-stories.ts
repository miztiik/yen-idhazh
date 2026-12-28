/** Once a placement has linked its new stories, which saved topics take them, and which new clusters does none cover? */
import type { PlaceNewStoriesResponse } from "./declare-tree-stage-contracts";
import { readTopicTree } from "./map-tree-records";
import { markSecondTopics, type SecondTopicRule } from "./mark-second-topics";
import { placeStoredEvents } from "./place-stored-events";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

/** Reads and writes the stores the link stage left open. */
export async function placeNewStories(input: Parameters<typeof placeStoredEvents>[0] & {
  /** The story clusters the link stage added. */
  newClusterIds: readonly string[];
  /** The events whose vectors the link stage changed. */
  changedEventIds: readonly string[];
  rule: SecondTopicRule;
}): Promise<Pick<PlaceNewStoriesResponse, "placed" | "unplaced" | "topic_coverage">> {
  const { newClusterIds, changedEventIds, rule, ...placement } = input;
  const { placed, unplaced, placedIds } = await placeStoredEvents(placement);
  const tree = await readTopicTree(input.clients.graph);
  // Saved topics do not move in a placement run, so only the events it changed can gain or lose a second one.
  const stored = captureStoredTree(tree);
  await markSecondTopics({ tree, eventIds: [...changedEventIds, ...placedIds], vectors: input.clients.vectors, rule });
  await writeTopicTree({ graph: input.clients.graph, stored, tree, aliases: [], changes: [], now: input.now });
  // After a recipe change or before the first fit there is no saved topic to try.
  if (input.recipeChanged || tree.topics.size === 0) return { placed, unplaced, topic_coverage: null };
  const held = newClusterIds.flatMap(id => {
    const cluster = tree.clusters.get(id);
    return cluster === undefined ? [] : [tree.events.get(cluster.event_id)!];
  });
  const uncovered = held.filter(event => event.topic_id === null).length;
  return { placed, unplaced, topic_coverage: { new_clusters: held.length, uncovered } };
}
