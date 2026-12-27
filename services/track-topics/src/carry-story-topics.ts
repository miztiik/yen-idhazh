/** Keeping the saved topics, which of them does each story group belong to today? */
import { assignTopic } from "./assign-story-topics";
import type { PreviousTopicMap, StoryGroup, Topic } from "./declare-topic-contracts";
import { countTopicStories, type GroupedStories, type PlacedTopics } from "./describe-topic-members";

/** The topic most of a group's already-seen stories had, or undefined when the group is new. */
function savedPlace(ids: readonly string[], saved: ReadonlyMap<string, StoryGroup>): StoryGroup | undefined {
  const votes = new Map<number, { count: number; group: StoryGroup }>();
  for (const id of ids) {
    const group = saved.get(id);
    if (group === undefined) continue;
    const vote = votes.get(group.topic_id);
    if (vote === undefined) votes.set(group.topic_id, { count: 1, group });
    else vote.count++;
  }
  return [...votes.values()].sort((a, b) => b.count - a.count || b.group.topic_id - a.group.topic_id)[0]?.group;
}

export function carryStoryTopics(grouped: GroupedStories, previous: PreviousTopicMap) {
  const saved = new Map(previous.story_groups.flatMap(group => group.story_ids.map(id => [id, group] as const)));
  let fresh = 0, unassigned = 0;
  const groups: StoryGroup[] = grouped.members.map((members, index) => {
    const ids = members.map(story => story.story_id);
    const before = savedPlace(ids, saved);
    let topicId: number, probability: number;
    if (before !== undefined) {
      [topicId, probability] = [before.topic_id, before.probability];
    } else {
      const assigned = assignTopic(grouped.vectors[index]!, previous.topics);
      [topicId, probability] = [assigned.topic_id, Math.max(0, Math.min(1, assigned.similarity))];
      fresh++;
      if (topicId === -1) unassigned++;
    }
    return { group_id: ids[0]!, story_ids: ids, central_story_id: ids[0]!, topic_id: topicId, probability };
  });

  const topicVectors: number[][][] = [];
  const topics: Topic[] = previous.topics.flatMap(topic => {
    const rows = groups.map((group, index) => ({ group, vector: grouped.vectors[index]! }))
      .filter(row => row.group.topic_id === topic.topic_id);
    // A topic whose stories all left the window is over.
    if (rows.length === 0) return [];
    topicVectors.push(rows.map(row => row.vector));
    return [{
      ...topic,
      label_check: "not_checked" as const,
      label_faithfulness: null,
      topic_sentences: topic.topic_sentences.filter(row => grouped.byId.has(row.story_id)),
      ...countTopicStories(rows, grouped),
    }];
  });
  return { placed: { groups, topics, topicVectors } satisfies PlacedTopics, fresh, unassigned };
}
