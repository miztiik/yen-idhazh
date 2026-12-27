/** Which events does the story-to-event linker form from story clusters held wholly in memory? */
import { deriveUrlKey } from "@idhazh/common-contracts";
import type { VectorClient } from "./call-vector-api";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { emptyTree, storiesOfEvent } from "./declare-topic-tree";
import { markText } from "./find-story-copy";
import { holdRunVectors } from "./hold-run-vectors";
import { nameJoinRule } from "./join-story-cluster";
import { linkClusterEvents, type ArrivingStory, type LinkDecision } from "./link-cluster-events";
import { listStoryNames } from "./list-story-names";
import { documentText } from "./read-story-document";

// A replay makes every event itself, so the linker finds them all in memory and there is nothing stored to search.
const NOTHING_STORED: Pick<VectorClient, "search" | "read" | "upsert" | "remove"> = {
  search: async () => [], read: async () => [], upsert: async () => [], remove: async () => {},
};

export type ReplayVectors = { meaning: number[]; topic: number[] };
export type ReplayCluster = { id: string; stories: readonly Story[] };
export type ReplayEvent = {
  event_id: string;
  /** In the order they joined, the founding one first. */
  cluster_ids: string[];
  /** Oldest observed first. */
  story_ids: string[];
  /** The stories that count towards its vectors, copies left out. */
  contributing: string[];
};

/** One night's linking over the clusters, from an empty tree. */
export async function replayEventLinking(input: {
  clusters: readonly ReplayCluster[];
  vectorsOf: (storyId: string) => ReplayVectors;
  settings: Pick<TrackTopicsSettings, "events" | "tree">;
}): Promise<{ events: ReplayEvent[]; decisions: LinkDecision[] }> {
  const { events: { link_similarity, anchored_similarity, anchored_shared }, tree: held } = input.settings;
  const { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, name_labels } = held;
  const rule = { founder_floor, link_similarity, anchored_similarity, anchored_shared, recent_members };
  const arrivals: ArrivingStory[] = input.clusters.flatMap(cluster => cluster.stories.map(story => {
    const text = documentText(story);
    const at = new Date(story.published_at ?? `${story.date}T00:00:00Z`).toISOString();
    const text_sha = markText(text);
    return {
      id: story.story_id, cluster_id: cluster.id, created_at: at, published_at: at, day: story.date,
      url_key: deriveUrlKey(story.url), text_sha, names: listStoryNames(story, null, name_labels),
      title: story.title, text, ...input.vectorsOf(story.story_id),
      mark: { text_sha, fingerprint: null, fingerprint_complete: false },
    };
  }));
  const tree = emptyTree();
  const decisions = await linkClusterEvents({
    tree, vectors: NOTHING_STORED, policy: { ...rule, retrieval_candidates, fingerprint_match_floor },
    ruleVersion: nameJoinRule(rule), baseSnapshotId: null,
    run: holdRunVectors(NOTHING_STORED, new Map(arrivals.map(story => [story.id, story.mark]))),
    changes: { record: () => {}, changes: () => [] },
  }, arrivals);
  const events = [...tree.events.values()].map(event => {
    const stories = storiesOfEvent(tree, event.id);
    return {
      event_id: event.id,
      cluster_ids: [...event.cluster_ids],
      story_ids: stories.map(story => story.id),
      contributing: stories.filter(story => story.contributes).map(story => story.id),
    };
  });
  return { events, decisions };
}
