/** What share of the last run's story clusters, events and topics kept their ID in this run? */
import type { MetricValue } from "./build-metric-rows";
import type { PreviousTopicMap, StoryEvent, StoryGroup, Topic, TopicMap } from "./declare-topic-contracts";

type Node = { id: string; story_ids: readonly string[] };

// A node of one story keeps its ID trivially, so it says nothing about identity.
const MIN_SHARED = 2;

const clusterNodes = (groups: readonly StoryGroup[]): Node[] =>
  groups.map(group => ({ id: group.group_id, story_ids: group.story_ids }));
const eventNodes = (events: readonly StoryEvent[]): Node[] =>
  events.map(event => ({ id: event.event_id, story_ids: event.story_ids }));
const topicNodes = (topics: readonly Topic[], groups: readonly StoryGroup[]): Node[] => topics.map(topic => ({
  id: topic.topic_key,
  story_ids: groups.filter(group => group.topic_id === topic.topic_id).flatMap(group => group.story_ids),
}));

/** Of last run's nodes with enough stories still in the window, those whose ID now holds most of them. */
function retention(
  metricId: string, before: readonly Node[], now: readonly Node[], window: ReadonlySet<string>, minShared: number,
): MetricValue {
  const ownerOf = new Map(now.flatMap(node => node.story_ids.map(id => [id, node.id] as const)));
  let kept = 0, counted = 0;
  for (const node of before) {
    const surviving = node.story_ids.filter(id => window.has(id));
    if (surviving.length < minShared) continue;
    counted++;
    const tally = new Map<string, number>();
    for (const id of surviving) {
      const owner = ownerOf.get(id);
      if (owner !== undefined) tally.set(owner, (tally.get(owner) ?? 0) + 1);
    }
    if (tally.has(node.id) && tally.get(node.id) === Math.max(...tally.values())) kept++;
  }
  return { metric_id: metricId, numerator: kept, denominator: counted };
}

export function measureIdRetention(previous: PreviousTopicMap, map: TopicMap, topicMinShared: number): MetricValue[] {
  const window = new Set(map.stories.map(story => story.story_id));
  return [
    retention("cluster_id_retention", clusterNodes(previous.story_groups), clusterNodes(map.story_groups), window, MIN_SHARED),
    retention("event_id_retention", eventNodes(previous.events), eventNodes(map.events), window, MIN_SHARED),
    // An update copies the saved topics, so only a fit says whether topics keep their keys.
    ...(map.fit_reason === null ? [] : [retention("topic_id_retention",
      topicNodes(previous.topics, previous.story_groups), topicNodes(map.topics, map.story_groups),
      window, topicMinShared)]),
  ];
}
