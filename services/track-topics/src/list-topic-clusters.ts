/** Which story clusters does each topic of a map hold, the most central first? */
import type { Story, TopicMap } from "./declare-topic-contracts";
import { clusterKey } from "./hold-out-headlines";

export type TopicCluster = { key: string; group_id: string; stories: Story[] };

export function listTopicClusters(
  map: Pick<TopicMap, "topics" | "story_groups" | "stories">,
): Map<number, TopicCluster[]> {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  return new Map(map.topics.map(topic => {
    const central = new Map(topic.central_story_ids.map((id, index) => [id, index]));
    const rank = (cluster: { central_story_id: string }) => central.get(cluster.central_story_id) ?? central.size;
    const groups = map.story_groups.filter(group => group.topic_id === topic.topic_id)
      .sort((a, b) => rank(a) - rank(b) || b.story_ids.length - a.story_ids.length || a.group_id.localeCompare(b.group_id));
    return [topic.topic_id, groups.map(group => {
      // The central report leads, then the others as the group lists them.
      const ids = [group.central_story_id, ...group.story_ids.filter(id => id !== group.central_story_id)];
      const members = ids.map(id => stories.get(id)!);
      return { key: clusterKey(members), group_id: group.group_id, stories: members };
    })];
  }));
}
