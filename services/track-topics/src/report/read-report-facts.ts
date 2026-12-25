/** Which topics, events and health checks does a report show, drawn from one topic map? */
import type { Story, StoryEvent, TopicMap } from "../declare-topic-contracts";
import { dayRange, plural, shortDay } from "./format-report-text";

export function readReportFacts(map: TopicMap) {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const events = map.events.filter(event => event.story_ids.length > 1);
  return {
    map,
    stories,
    groups: new Map(map.story_groups.map(group => [group.group_id, group])),
    topics: [...map.topics].sort((a, b) => b.story_count - a.story_count),
    labels: new Map(map.topics.map(topic => [topic.topic_id, topic.label])),
    events,
    digested: events.filter(event => event.digest !== null),
    watch: map.quality.filter(measure => measure.status === "watch"),
    // On a first run every topic is new, so none is marked.
    newTopics: new Set(map.fit_reason === "first_run" ? []
      : map.topics.filter(topic => topic.first_seen === map.window.to).map(topic => topic.topic_id)),
    unassigned: map.story_groups.filter(group => group.topic_id === -1).flatMap(group => group.story_ids),
    taskMs: map.stages.reduce((total, stage) => total + stage.duration_ms, 0),
  };
}
export type ReportFacts = ReturnType<typeof readReportFacts>;

export const headlineOf = (event: StoryEvent, stories: ReadonlyMap<string, Story>) =>
  event.digest?.headline ?? stories.get(event.story_ids[0]!)!.title;

export function eventDays(event: StoryEvent, stories: ReadonlyMap<string, Story>): string {
  const { first_published_at: first, last_published_at: last } = event;
  return first !== null && last !== null ? dayRange(first, last) : shortDay(stories.get(event.story_ids[0]!)!.date);
}

export const eventCounts = (event: StoryEvent, stories: ReadonlyMap<string, Story>) =>
  `${plural(event.story_ids.length, "report")}, ${plural(event.source_count, "source")}, ${eventDays(event, stories)}`;
