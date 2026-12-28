/** What shape do one map's events and the live story clusters have, as metric values? */
import type { ActiveCluster } from "@idhazh/common-contracts";
import type { MetricValue } from "./build-metric-rows";
import { storyTime } from "./read-story-document";
import type { Story, TopicMap } from "./declare-topic-contracts";
import { eventDays, measureEventChains } from "./measure-event-chains";

type Shape = Pick<TopicMap, "events" | "story_groups" | "stories">;

const measured = (metric_id: string, numerator: number, denominator: number): MetricValue =>
  ({ metric_id, numerator, denominator });

export function measureTreeShape(map: Shape, joinWindowHours: number): MetricValue[] {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const groups = new Map(map.story_groups.map(group => [group.group_id, group]));
  const multiReport = map.events.filter(event => event.story_ids.length > 1);
  const multiCluster = map.events.filter(event => event.group_ids.length > 1);
  let across = 0, partly = 0;
  for (const event of multiCluster) {
    const topics = event.group_ids.map(id => groups.get(id)!.topic_id);
    const placed = new Set(topics.filter(topic => topic >= 0));
    if (placed.size > 1) across++;
    if (placed.size > 0 && topics.includes(-1)) partly++;
  }
  const spanDays = multiReport.reduce(
    (total, event) => total + eventDays(event.story_ids.map(id => storyTime(stories.get(id)!))), 0);
  const chains = measureEventChains(map, joinWindowHours);
  return [
    measured("events_across_topics", across, multiCluster.length),
    measured("events_partly_unplaced", partly, multiCluster.length),
    measured("reports_per_event", map.events.reduce((total, event) => total + event.story_ids.length, 0), map.events.length),
    measured("event_singletons", map.events.length - multiReport.length, map.events.length),
    measured("event_span_days", spanDays, multiReport.length),
    measured("multi_day_events", chains.multi_day_events, multiReport.length),
    measured("events_longer_than_join_window", chains.events_longer_than_join_window, multiReport.length),
    measured("longest_event_days", chains.longest_event_days, map.events.length === 0 ? 0 : 1),
    measured("repeated_headline_events", chains.repeated_headline_events, multiCluster.length),
    measured("cluster_copy_share", map.stories.length - map.story_groups.length, map.stories.length),
  ];
}

/** The central report of each story cluster of every event that holds two or more, oldest cluster first. */
export function listEventThreads(map: Shape): Story[][] {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const groups = new Map(map.story_groups.map(group => [group.group_id, group]));
  return map.events.filter(event => event.group_ids.length > 1).map(event => event.group_ids
    .map(id => groups.get(id)!)
    .map(group => ({
      first: Math.min(...group.story_ids.map(id => storyTime(stories.get(id)!))),
      id: group.group_id,
      central: stories.get(group.central_story_id)!,
    }))
    .sort((a, b) => a.first - b.first || a.id.localeCompare(b.id))
    .map(cluster => cluster.central));
}

export const listThreadLinks = (threads: readonly (readonly Story[])[]): [string, string][] =>
  threads.flatMap(thread => thread.slice(1).map((story, index): [string, string] => [thread[index]!.story_id, story.story_id]));

/** `similarity` holds one value for each of `listThreadLinks(threads)`, in that order. */
export function measureWeakestLinks(threads: readonly (readonly Story[])[], similarity: readonly number[]): MetricValue {
  if (similarity.length !== listThreadLinks(threads).length) throw new Error("Each consecutive pair needs one similarity");
  let start = 0, total = 0;
  for (const thread of threads) {
    total += Math.min(...similarity.slice(start, start + thread.length - 1));
    start += thread.length - 1;
  }
  return measured("event_weakest_link", total, threads.length);
}

export function measureClusterSizes(clusters: readonly Pick<ActiveCluster, "keys">[]): MetricValue[] {
  const sizes = clusters.map(cluster => cluster.keys.length).sort((a, b) => a - b);
  const once = sizes.length === 0 ? 0 : 1;
  return [
    measured("cluster_size_p95", sizes[Math.ceil(sizes.length * 0.95) - 1] ?? 0, once),
    measured("cluster_size_max", sizes.at(-1) ?? 0, once),
    measured("cluster_singletons", sizes.filter(size => size === 1).length, sizes.length),
  ];
}
