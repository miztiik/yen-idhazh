/** What does one set of story groups say about the topic that holds them? */
import { orderByCentrality } from "./compare-vectors";
import type { Story, StoryGroup, Topic } from "./declare-topic-contracts";

const CENTRAL_STORIES = 5;

export type GroupedStories = {
  members: Story[][];
  /** The most central report of each group, and its topic vector. */
  representatives: Story[];
  vectors: number[][];
  byId: ReadonlyMap<string, Story>;
};

export type PlacedTopics = { groups: StoryGroup[]; topics: Topic[]; topicVectors: number[][][] };

export function countTopicStories(
  rows: readonly { group: StoryGroup; vector: number[] }[],
  grouped: Pick<GroupedStories, "byId">,
) {
  const stories = rows.flatMap(row => row.group.story_ids.map(id => grouped.byId.get(id)!));
  return {
    story_count: stories.length,
    source_count: new Set(stories.map(story => story.source_id)).size,
    central_story_ids: orderByCentrality(rows, row => row.vector)
      .slice(0, CENTRAL_STORIES).map(row => row.group.central_story_id),
  };
}
