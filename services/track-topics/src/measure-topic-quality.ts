/** What do a topic map's own counts say about its quality, with no labelled answers? */
import type { StoryEvent, StoryGroup, Topic, TopicMetrics } from "./declare-topic-contracts";

const share = (part: number, whole: number) => whole === 0 ? 0 : part / whole;

export function measureTopicQuality(input: {
  groups: readonly StoryGroup[];
  topics: readonly Topic[];
  events: readonly StoryEvent[];
  relative_validity: number | null;
  skipped: number;
}): TopicMetrics {
  const stories = input.groups.reduce((total, group) => total + group.story_ids.length, 0);
  const outliers = input.groups.filter(group => group.topic_id === -1)
    .reduce((total, group) => total + group.story_ids.length, 0);
  const words = input.topics.flatMap(topic => topic.keywords.slice(0, 10).map(keyword => keyword.term.toLowerCase()));
  return {
    stories,
    story_groups: input.groups.length,
    topics: input.topics.length,
    events: input.events.length,
    multi_report_events: input.events.filter(event => event.story_ids.length > 1).length,
    outlier_share: share(outliers, stories),
    largest_topic_share: share(Math.max(0, ...input.topics.map(topic => topic.story_count)), stories),
    keyword_diversity: share(new Set(words).size, words.length),
    relative_validity: input.relative_validity,
    skipped_stories: input.skipped,
  };
}
