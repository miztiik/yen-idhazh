/** Which events does the story-to-event linker form inside one story set, held wholly in memory? */
import { deriveUrlKey } from "@idhazh/common-contracts";
import { documentText } from "./build-topic-map";
import type { VectorClient } from "./call-vector-api";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { emptyTree, storiesOfEvent } from "./declare-topic-tree";
import { markText } from "./find-story-copy";
import { holdRunVectors } from "./hold-run-vectors";
import { nameJoinRule } from "./join-story-cluster";
import { linkClusterEvents, type ArrivingStory } from "./link-cluster-events";
import { listStoryNames } from "./list-story-names";

// A replay makes every event itself, so the linker finds them all in memory and there is nothing stored to search.
const NOTHING_STORED: Pick<VectorClient, "search" | "read" | "upsert" | "remove"> = {
  search: async () => [], read: async () => [], upsert: async () => [], remove: async () => {},
};

export type ReplayVectors = { meaning: number[]; topic: number[] };

/** The story IDs of each event, sets linked on their own. Each story stands as its own story cluster. */
export async function replayEventLinking(input: {
  sets: readonly (readonly Story[])[];
  vectorsOf: (storyId: string) => ReplayVectors;
  settings: Pick<TrackTopicsSettings, "events" | "tree">;
}): Promise<string[][]> {
  const { events: { link_similarity, anchored_similarity, anchored_shared }, tree: held } = input.settings;
  const { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, name_labels } = held;
  const rule = { founder_floor, link_similarity, anchored_similarity, anchored_shared, recent_members };
  const policy = { ...rule, retrieval_candidates, fingerprint_match_floor };
  const linked: string[][] = [];
  for (const set of input.sets) {
    const arrivals: ArrivingStory[] = set.map(story => {
      const text = documentText(story);
      const at = new Date(story.published_at ?? `${story.date}T00:00:00Z`).toISOString();
      const text_sha = markText(text);
      return {
        id: story.story_id, cluster_id: story.story_id, created_at: at, published_at: at, day: story.date,
        url_key: deriveUrlKey(story.url), text_sha, names: listStoryNames(story, null, name_labels),
        title: story.title, text, ...input.vectorsOf(story.story_id),
        mark: { text_sha, fingerprint: null, fingerprint_complete: false },
      };
    });
    const tree = emptyTree();
    await linkClusterEvents({
      tree, vectors: NOTHING_STORED, policy, ruleVersion: nameJoinRule(rule), baseSnapshotId: null,
      run: holdRunVectors(NOTHING_STORED, new Map(arrivals.map(story => [story.id, story.mark]))),
      changes: { record: () => {}, changes: () => [] },
    }, arrivals);
    linked.push(...[...tree.events.keys()].map(id => storiesOfEvent(tree, id).map(story => story.id)));
  }
  return linked;
}
