/** Which topics and events are hot at one instant, and which recent stories wear their pill? */
import type { HotEntry, HotStory } from "@idhazh/common-contracts";
import { checkStoredNames, nameKey } from "./check-topic-name";
import type { NameCheck, Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import {
  byObservation, storiesOfEvent, type TopicTree, type TreeEvent, type TreeStory, type TreeTopic,
} from "./declare-topic-tree";
import { measureEventActivity, type EventActivity } from "./measure-event-activity";
import { publisherName } from "./strip-publisher-name";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MAX_NAME_CHARS = 500;

export type RankInput = {
  tree: TopicTree;
  /** The window's published stories, whose headlines, publishers and days the ranking reads. */
  stories: readonly Story[];
  /** The window's last published day. */
  to: string;
  countedAt: Date;
  settings: Pick<TrackTopicsSettings, "hot" | "tree" | "labels">;
  /** Topics the last list held as hot, which stay hot down to exit_ratio. */
  hotTopics: ReadonlySet<string>;
  /** Names the judge found do not cover their topic. */
  refusedNames: readonly string[];
};

/** How many of the newest published day's shown stories wear a pill. */
export type HomeShare = { date: string; stories: number; pilled: number };
export type Ranking = { entries: HotEntry[]; stories: HotStory[]; home: HomeShare | null };

type Report = { at: number; publisher: string };
type Hot = { entry: HotEntry; activity: number };

const headlineKey = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Each story whose text and headline no earlier one of these holds, so a syndicated copy counts once. */
function listReports(stories: readonly TreeStory[], published: ReadonlyMap<string, Story>): Report[] {
  const seen = new Set<string>();
  return [...stories].sort(byObservation).flatMap(story => {
    const held = published.get(story.id);
    const keys = [`text ${story.text_sha}`, ...held === undefined ? [] : [`headline ${headlineKey(held.title)}`]];
    const copy = keys.some(key => seen.has(key));
    for (const key of keys) seen.add(key);
    // A story older than the window names no publisher here, and no recent count reaches back to it.
    return copy || held === undefined
      ? [] : [{ at: Date.parse(story.created_at), publisher: publisherName(held.source_name).toLowerCase() }];
  });
}

function countWindow(reports: readonly Report[], end: number, hours: number) {
  const held = reports.filter(report => report.at > end - hours * HOUR_MS && report.at <= end);
  return { reports: held.length, outlets: new Set(held.map(report => report.publisher)).size };
}

function describeEntry(
  kind: HotEntry["kind"], id: string, name: string, reports: readonly Report[], now: number, hours: number,
): HotEntry {
  const current = countWindow(reports, now, hours);
  const before = countWindow(reports, now - hours * HOUR_MS, hours);
  return {
    entry_id: id, kind, name: name.slice(0, MAX_NAME_CHARS), window_hours: hours,
    reports: current.reports, outlets: current.outlets, reports_before: before.reports, outlets_before: before.outlets,
  };
}

/** The sum over contributions observed by `instant` of exp(-age / tau), as activity is measured today. */
const activityAt = (contributions: readonly { at: number; tau: number }[], instant: number) =>
  contributions.reduce((total, one) => one.at > instant ? total : total + Math.exp((one.at - instant) / (one.tau * DAY_MS)), 0);

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The names a reader may see: those passing the name checks today that the judge has not found too narrow. */
function listShownNames(
  input: RankInput, eventsOf: ReadonlyMap<string, TreeEvent[]>, published: ReadonlyMap<string, Story>,
): Map<string, string> {
  const topics = [...input.tree.topics.values()];
  const clusters = new Map(topics.map((topic, at) => [at, (eventsOf.get(topic.id) ?? [])
    .flatMap(event => [...event.cluster_ids])
    .map(id => ({ stories: [...input.tree.clusters.get(id)!.story_ids].flatMap(story => published.get(story) ?? []) }))
    .filter(cluster => cluster.stories.length > 0)]));
  const checked = topics.map((topic, at) => ({
    topic_id: at, label: topic.name ?? "", label_reason: topic.name === null ? "not_labelled" as const : topic.label_reason,
    keywords: topic.keywords, label_check: "not_checked" as NameCheck,
    story_count: clusters.get(at)!.reduce((total, cluster) => total + cluster.stories.length, 0),
  }));
  checkStoredNames(checked, clusters, input.settings.labels);
  const refused = new Set(input.refusedNames.map(nameKey));
  return new Map(checked.flatMap(row => row.label_check === "passed" && !refused.has(nameKey(row.label))
    ? [[topics[row.topic_id]!.id, row.label] as const] : []));
}

export function rankHotTopics(input: RankInput): Ranking {
  const { tree, settings: { hot } } = input;
  const now = input.countedAt.getTime();
  const published = new Map(input.stories.map(story => [story.story_id, story]));
  const activity = measureEventActivity(tree, now, input.settings.tree);
  const eventsOf = new Map<string, TreeEvent[]>();
  for (const event of tree.events.values()) {
    if (event.topic_id !== null) eventsOf.set(event.topic_id, [...eventsOf.get(event.topic_id) ?? [], event]);
  }
  const names = listShownNames(input, eventsOf, published);

  const hotTopics = [...names].flatMap(([id, name]): Hot[] => {
    const events = eventsOf.get(id)!;
    const stories = events.flatMap(event => storiesOfEvent(tree, event.id));
    const contributions = events.flatMap(event => storiesOfEvent(tree, event.id)
      .filter(story => story.contributes)
      .map(story => ({ at: Date.parse(story.created_at), tau: activity.get(event.id)!.tau_days })));
    const current = activityAt(contributions, now);
    const usual = median(Array.from({ length: hot.baseline_days }, (_, back) =>
      activityAt(contributions, now - (back + 1) * DAY_MS)));
    const reports = listReports(stories, published);
    const inWindow = countWindow(reports, now, hot.outlet_hours);
    const enters = current >= hot.activity_ratio * usual && inWindow.outlets >= hot.min_outlets;
    // A young topic's usual activity is zero, so staying hot also needs a report in the window.
    const stays = input.hotTopics.has(id) && current >= hot.exit_ratio * usual && inWindow.reports > 0;
    if (current <= 0 || !(enters || stays)) return [];
    return [{ entry: describeEntry("topic", id, name, reports, now, hot.outlet_hours), activity: current }];
  }).sort(byActivity).slice(0, hot.max_topics);

  const hotEvents = [...tree.events.values()].flatMap((event): Hot[] => {
    const stories = storiesOfEvent(tree, event.id);
    if (event.name === null || stories.length < hot.event_outlets) return [];
    const reports = listReports(stories, published);
    if (countWindow(reports, now, hot.event_hours).outlets < hot.event_outlets) return [];
    return [{
      entry: describeEntry("event", event.id, event.name, reports, now, hot.event_hours),
      activity: activity.get(event.id)!.activity,
    }];
  }).sort(byActivity);

  const { stories, home } = pillStories(input, activity, hotEvents, hotTopics);
  return { entries: [...hotEvents, ...hotTopics].sort(byActivity).map(one => one.entry), stories, home };
}

const byActivity = (a: Hot, b: Hot) => b.activity - a.activity || a.entry.entry_id.localeCompare(b.entry.entry_id);

/** An event is confidently in its topic when it sits at or above that topic's own cut-off. */
const sitsConfidently = (event: TreeEvent, topic: TreeTopic) =>
  event.topic_weight !== null && event.topic_weight.value >= topic.assign_threshold;

/**
 * Stories of the last pill days in a hot event or in a hot topic, either of the event's two, hot events first, capped
 * per published day. A topic's own activity counts only the events it is the primary topic of.
 */
function pillStories(
  input: RankInput, activity: ReadonlyMap<string, EventActivity>, hotEvents: readonly Hot[], hotTopics: readonly Hot[],
): Pick<Ranking, "stories" | "home"> {
  const { tree, settings: { hot } } = input;
  const byEvent = new Map(hotEvents.map(one => [one.entry.entry_id, one]));
  const byTopic = new Map(hotTopics.map(one => [one.entry.entry_id, one]));
  const days = new Set(Array.from({ length: hot.pill_days }, (_, back) =>
    new Date(Date.parse(`${input.to}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10)));
  // A story folded behind another one is not shown, so it neither wears a pill nor counts towards the share.
  const shown = input.stories.filter(story => story.same_story_as === null);
  const shownOn = new Map<string, number>();
  for (const story of shown) shownOn.set(story.date, (shownOn.get(story.date) ?? 0) + 1);

  const candidates = shown.filter(story => days.has(story.date)).flatMap(story => {
    const held = tree.stories.get(story.story_id);
    if (held === undefined) return [];
    const event = tree.events.get(tree.clusters.get(held.cluster_id)!.event_id)!;
    const topic = event.topic_id === null ? undefined : tree.topics.get(event.topic_id);
    // A second topic already passed a higher bar than any cut-off, so it needs no check of its own.
    const entry = byEvent.get(event.id)
      ?? (topic !== undefined && sitsConfidently(event, topic) ? byTopic.get(topic.id) : undefined)
      ?? (event.also_in === undefined ? undefined : byTopic.get(event.also_in));
    return entry === undefined
      ? [] : [{ story, entry, eventActivity: activity.get(event.id)!.activity, at: Date.parse(held.created_at) }];
  }).sort((a, b) => b.story.date.localeCompare(a.story.date)
    // A hot event is breaking news, so its stories go before the routine ones of its own hot topic.
    || Number(b.entry.entry.kind === "event") - Number(a.entry.entry.kind === "event")
    || b.entry.activity - a.entry.activity
    || b.eventActivity - a.eventActivity || b.at - a.at || a.story.story_id.localeCompare(b.story.story_id));

  const taken = new Map<string, number>();
  const stories = candidates.flatMap(({ story, entry }): HotStory[] => {
    const used = taken.get(story.date) ?? 0;
    if (used >= Math.floor(hot.max_home_share * shownOn.get(story.date)!)) return [];
    taken.set(story.date, used + 1);
    return [{ item_id: story.story_id, date: story.date, entry_id: entry.entry.entry_id }];
  });
  const newest = [...shownOn.keys()].sort().at(-1);
  return {
    stories,
    home: newest === undefined ? null : { date: newest, stories: shownOn.get(newest)!, pilled: taken.get(newest) ?? 0 },
  };
}
