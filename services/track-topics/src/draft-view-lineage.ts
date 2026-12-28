/** Which topics and events does the view's lineage draw, and how active was each on each day? */
import type {
  TopicTreeView, ViewChange, ViewEvent, ViewTopic,
} from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { TreeSettings } from "./declare-tree-settings";
import type { ViewFacts } from "./declare-view-facts";
import { dayOfChange } from "./draft-view-changes";
import { draftEventThread, indexClusters } from "./draft-event-thread";
import type { ViewMap, ViewNames } from "./name-view-records";
import { readEventAnswers } from "./read-event-answers";
import { traceEventDays, type EventTrace, type TracedStory } from "./trace-event-days";

const NO_TOPIC = "No topic yet";

type Candidate = { event_id: string; topic_id: string | null; total: number; reports: number; build: () => ViewEvent };

const total = (activity: readonly (number | null)[]) => activity.reduce<number>((sum, value) => sum + (value ?? 0), 0);

/** A second topic rests on its topic's own name, so it takes tonight's name and goes once there is none. */
const secondTopic = (id: string | null, names: ViewNames) =>
  id !== null && names.ownName(id) ? { id, name: names.topic(id) } : null;

/** A series that ends on `day`, drawn thin that day where nothing recorded it, so it reaches the day it ended. */
const endOn = (activity: readonly (number | null)[], days: readonly string[], day: string) =>
  activity.map((value, at) => days[at]! > day ? null : days[at] === day ? value ?? 0 : value);

/** A previous view's series on tonight's days; null where it recorded none. */
function recall(held: readonly (number | null)[], previousDays: readonly string[], days: readonly string[]) {
  const recorded = new Map(previousDays.map((day, at) => [day, held[at] ?? null]));
  return days.map(day => recorded.get(day) ?? null);
}

function storiesByEvent(facts: ViewFacts): Map<string, TracedStory[]> {
  const eventOf = new Map(facts.clusters.map(cluster => [cluster.cluster_id, cluster.event_id]));
  const stories = new Map<string, TracedStory[]>();
  for (const story of facts.stories) {
    const event = eventOf.get(story.cluster_id)!;
    const held = stories.get(event) ?? [];
    if (held.length === 0) stories.set(event, held);
    held.push(story);
  }
  return stories;
}

/**
 * An event the hot tree no longer holds keeps the days the previous view recorded: a merged one ends on the day it
 * joined its heir, and a retired one thins to a hairline on the day it went dormant.
 */function carryEvent(input: {
  held: ViewEvent;
  previousDays: readonly string[];
  days: readonly string[];
  facts: ViewFacts;
  names: ViewNames;
  changes: readonly ViewChange[];
}): ViewEvent | null {
  const { held, days, facts } = input;
  let activity = recall(held.activity, input.previousDays, days);
  if (activity.every(value => value === null)) return null;
  const before = held.states.filter(state => state.from <= days[0]!).at(-1);
  let states = [
    ...(before === undefined ? [] : [{ from: days[0]!, state: before.state }]),
    ...held.states.filter(state => state.from > days[0]!),
  ];
  let { state, topic_id, also_in } = held;
  const topicMergeOf = (id: string | null) => input.changes.find(change =>
    change.op === "merge" && change.level === "topic" && change.from.some(from => from.id === id))?.into[0];
  const merge = input.changes.find(change =>
    change.op === "merge" && change.level === "event" && change.from.some(from => from.id === held.event_id));
  if (merge !== undefined) {
    activity = endOn(activity, days, merge.day);
    topic_id = facts.events.find(event => event.event_id === merge.into[0]!.id)?.topic_id ?? topic_id;
  } else if (state !== "dormant") {
    const retired = facts.changes.find(change => change.op === "dormant" && change.subject_id === held.event_id);
    const after = days.find(day => day > input.previousDays.at(-1)!) ?? days.at(-1)!;
    const day = retired === undefined ? after : dayOfChange(retired.decided_at, days);
    activity = endOn(activity, days, day);
    states = [...states.filter(one => one.from < day), { from: day < days[0]! ? days[0]! : day, state: "dormant" }];
    state = "dormant";
  }
  topic_id = topicMergeOf(topic_id)?.id ?? topic_id;
  // A second topic also goes once it merges away or becomes the primary.
  also_in = also_in === null || topicMergeOf(also_in.id) !== undefined || also_in.id === topic_id
    ? null : secondTopic(also_in.id, input.names);
  return { ...held, activity, states, state, topic_id, also_in };
}

/** Where each merged-away event's stories went, and when. */
const mergesOfEvents = (changes: ViewFacts["changes"]) => new Map(changes
  .filter(change => change.op === "merge" && change.level === "event" && change.to_ids.length > 0)
  .flatMap(change => change.from_ids.map(id => [id, { into: change.to_ids[0]!, at: change.decided_at }] as const)));

/** The event a chain of merges ends in, and when the last of those merges happened. */
function followMerges(eventId: string, merges: ReturnType<typeof mergesOfEvents>) {
  const seen = new Set([eventId]);
  let survivor = eventId;
  let merged_at: string | null = null;
  for (let next = merges.get(survivor); next !== undefined && !seen.has(next.into); next = merges.get(survivor)) {
    seen.add(next.into);
    survivor = next.into;
    if (merged_at === null || next.at > merged_at) merged_at = next.at;
  }
  return { survivor, merged_at };
}

/** A topic merged away keeps its own recorded line, listed after its heir so the chart can curve one into the other. */
function carryMergedTopics(input: {
  previous: TopicTreeView | null;
  days: readonly string[];
  changes: readonly ViewChange[];
  topics: readonly ViewTopic[];
}): ViewTopic[] {
  const { previous, days } = input;
  const listed = [...input.topics];
  // Newest merge first, so a chain lists each heir before what merged into it.
  for (const change of input.changes) {
    if (previous === null || change.op !== "merge" || change.level !== "topic") continue;
    for (const { id } of change.from) {
      const held = previous.topics.find(topic => topic.topic_id === id);
      if (held === undefined || listed.some(topic => topic.topic_id === id)) continue;
      const activity = recall(held.activity, previous.days, days);
      if (activity.every(value => value === null)) continue;
      const heir = listed.findIndex(topic => topic.topic_id === change.into[0]!.id);
      const unfiled = listed.findIndex(topic => topic.topic_id === null);
      listed.splice(heir >= 0 ? heir + 1 : unfiled >= 0 ? unfiled : listed.length, 0,
        { topic_id: id, name: held.name, activity: endOn(activity, days, change.day), events: 0 });
    }
  }
  return listed;
}

export function draftViewLineage(input: {
  facts: ViewFacts;
  map: ViewMap;
  previous: TopicTreeView | null;
  names: ViewNames;
  changes: readonly ViewChange[];
  days: readonly string[];
  settings: TreeSettings;
  window_days: number;
}): { topics: ViewTopic[]; events: ViewEvent[] } {
  const { facts, map, previous, names, days, settings } = input;
  const stories = storiesByEvent(facts);
  const clusters = indexClusters(facts, names);
  const records = new Map(facts.event_facts.map(record => [record.event_id, record]));
  const explanations = new Map(map.events.map(event => [event.event_id, event.explanation]));
  const sources = new Map(map.stories.map(story => [story.story_id, story.source_name]));
  const answered = new Map(previous?.events.map(event => [event.event_id, event.five_w1h]) ?? []);
  const topicSeries = new Map<string | null, number[]>();
  const addToTopic = (topic: string | null, activity: readonly (number | null)[]) => {
    const series = topicSeries.get(topic) ?? days.map(() => 0);
    topicSeries.set(topic, series.map((value, at) => value + (activity[at] ?? 0)));
  };

  const candidates: Candidate[] = [];
  for (const event of facts.events) {
    const held = stories.get(event.event_id) ?? [];
    if (held.length === 0) continue;
    const trace: EventTrace = traceEventDays({
      stories: held, tau_days: event.tau_days, days, read_at: facts.read_at, window_days: input.window_days,
      state: event.state, settings,
    });
    addToTopic(event.topic_id, trace.activity);
    if (held.length < 2) continue;
    candidates.push({
      event_id: event.event_id, topic_id: event.topic_id, total: total(trace.activity), reports: held.length,
      build: () => ({
        event_id: event.event_id,
        topic_id: event.topic_id,
        also_in: secondTopic(event.also_topic_id, names),
        name: names.event(event.event_id),
        state: event.state ?? trace.states.at(-1)?.state ?? "emerging",
        half_life_days: Math.round(event.tau_days * Math.LN2 * 10) / 10,
        reports: held.length,
        activity: trace.activity,
        states: trace.states,
        five_w1h: readEventAnswers({
          facts: records.get(event.event_id), explanation: explanations.get(event.event_id),
          previous: answered.get(event.event_id) ?? [], sourceOf: id => sources.get(id),
        }),
        ...draftEventThread({
          eventId: event.event_id, clusters, relations: facts.relations, limit: settings.view_thread_clusters,
        }),
      }),
    });
  }

  const live = new Set(facts.events.map(event => event.event_id));
  const listedBefore = new Set(previous?.events.map(event => event.event_id));
  const merges = mergesOfEvents(facts.changes);
  for (const held of previous?.events ?? []) {
    if (live.has(held.event_id)) continue;
    const carried = carryEvent({
      held, previousDays: previous!.days, days, facts, names, changes: input.changes,
    });
    if (carried === null) continue;
    // A merged event's stories are already in its survivor's line: a live survivor traces them, and a previous view
    // drafted after the merge recorded them.
    const { survivor, merged_at } = followMerges(held.event_id, merges);
    const counted = merged_at !== null
      && (live.has(survivor) || (listedBefore.has(survivor) && previous!.generated_at >= merged_at));
    if (!counted) addToTopic(carried.topic_id, carried.activity);
    candidates.push({
      event_id: carried.event_id, topic_id: carried.topic_id, total: total(carried.activity),
      reports: carried.reports, build: () => carried,
    });
  }

  const listed = Map.groupBy(candidates, candidate => candidate.topic_id);
  const weight = (topic: string | null) => total(topicSeries.get(topic) ?? []);
  const ranked: (string | null)[] = [...listed.keys()].filter((topic): topic is string => topic !== null)
    .sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))
    .slice(0, settings.view_top_topics);
  if (listed.has(null)) ranked.push(null);

  const events = ranked.flatMap(topic => [...listed.get(topic)!]
    .sort((a, b) => b.total - a.total || b.reports - a.reports || a.event_id.localeCompare(b.event_id))
    .slice(0, settings.view_events_per_topic)
    .map(candidate => candidate.build()));
  const topics = ranked.map(topic => ({
    topic_id: topic,
    name: topic === null ? NO_TOPIC : names.topic(topic),
    activity: (topicSeries.get(topic) ?? days.map(() => 0)).map(value => Math.round(value * 1000) / 1000),
    events: listed.get(topic)!.length,
  }));
  return { topics: carryMergedTopics({ previous, days, changes: input.changes, topics }), events };
}
