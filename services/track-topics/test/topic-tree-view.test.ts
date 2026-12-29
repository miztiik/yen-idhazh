/** Does a run's console view draw the grown tree: lineage with carried events, threads and judged clusters? */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deriveUrlKey } from "@idhazh/common-contracts";
import {
  TOPIC_TREE_VIEW_PATH, TopicTreeViewSchema, type TopicTreeView,
} from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import type { ViewFacts } from "../src/declare-view-facts";
import { draftViewChanges } from "../src/draft-view-changes";
import { draftViewLineage } from "../src/draft-view-lineage";
import { landTopicView } from "../src/land-topic-view";
import { markDayClusters } from "../src/mark-day-clusters";
import { nameViewRecords, type ViewMap } from "../src/name-view-records";
import { readViewFacts } from "../src/read-view-facts";
import {
  draftTopicTreeView, DRAFT_VIEW_FILE, readJudgedAnswers, readPreviousView,
} from "../src/write-topic-tree-view";
import {
  NOW, openTreeHarness, repository, runTreeJob, story, TREE, WINDOW, type TreeHarness,
} from "./run-tree-job";

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const VECTORS: [string, number[]][] = [["Quake hits port city", [1, 0, 0, 0]], ["Cup final tonight", [0, 0, 1, 0]],
  // 40 degrees apart: close enough to link, too far to share an event.
  ["Fire guts Acme Chemicals plant", [0, 1, 0, 0]], ["Acme Chemicals shares slide after fire", [0, 0.766, 0, 0.643]]];
const encode = async (texts: readonly string[]) =>
  texts.map(text => VECTORS.find(([title]) => text.includes(title))?.[1] ?? null);
const cluster = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [QUAKE, CUP] = [cluster(1), cluster(9)];
const STORIES = [
  story("news-01", "Quake hits port city", 1), story("news-02", "Quake hits port city", 2, "A second report."),
  story("news-07", "Cup final tonight", 7), story("news-08", "Cup final tonight", 8, "A second preview."),
];
const PLACED = { "news-01": QUAKE, "news-02": QUAKE, "news-07": CUP, "news-08": CUP };

const mapOf = (stories: readonly Story[], extra: Partial<ViewMap> = {}): ViewMap =>
  ({ topics: [], events: [], story_groups: [], stories: [...stories], ...extra });

/** Headlines that end with their vector's angle, so a merge can be set up report by report. */
const angled = async (texts: readonly string[]) => texts.map(text => {
  const angle = Number(/ at (\d+)/.exec(text)![1]) * Math.PI / 180;
  return [Math.cos(angle), Math.sin(angle), 0, 0];
});

let settings: TrackTopicsSettings;
beforeAll(async () => {
  settings = { ...await loadTrackTopicsSettings(repository), tree: TREE };
});

describe("the view of a grown tree", () => {
  let harness: TreeHarness;
  beforeEach(async () => {
    harness = await openTreeHarness();
  });
  afterEach(async () => {
    await harness.close();
  });

  const readFacts = () => harness.withJob(async clients => {
    const load = await clients.state.load({ allow_empty_start: false });
    await clients.graph.open(load.directory);
    await clients.vectors.open(load.directory, RECIPE);
    return readViewFacts({
      graph: clients.graph, vectors: clients.vectors, window: WINDOW, now: NOW, settings: TREE,
      lifecycle: { recovered: 0, retired: 0 },
    });
  });
  const draft = (facts: ViewFacts, previous: TopicTreeView | null, map = mapOf(STORIES)) =>
    draftTopicTreeView({ facts, map, previous, judged: null, settings, runId: "2026-12-24-1", now: NOW });

  test("lists each multi-report event with its thread, and carries a merged one up to the day it merged", async () => {
    await runTreeJob(harness, { stories: STORIES, placed: PLACED, recipe: RECIPE, encode, settings });
    const first = draft(await readFacts(), null);
    expect(first.days.at(-1)).toBe("2026-12-24");
    expect(first.events.map(event => event.reports)).toEqual([2, 2]);
    const cup = first.events.find(event => event.clusters[0]!.cluster_id === CUP)!;
    expect(cup.activity.slice(-5).every(value => value !== null && value > 0)).toBe(true);
    expect(cup.activity.at(-6)).toBeNull();
    expect(first.topics.map(topic => [topic.topic_id, topic.events])).toEqual([[null, 2]]);
    expect(first.cluster_days.map(day => day.clusters.length)).toEqual([0, 0, 0]);

    // The story-cluster service folds the cup reports into the quake's cluster, so the cup event merges away.
    await runTreeJob(harness, {
      stories: STORIES, placed: { ...PLACED, "news-07": QUAKE, "news-08": QUAKE }, merged: { [CUP]: QUAKE },
      recipe: RECIPE, encode, settings,
    });
    const second = draft(await readFacts(), first);
    const quake = second.events.find(event => event.reports === 4)!;
    expect(second.changes).toMatchObject([{ op: "merge", level: "event", from: [{ id: cup.event_id, name: cup.name }],
      into: [{ id: quake.event_id }] }]);
    const carried = second.events.find(event => event.event_id === cup.event_id)!;
    expect(carried.activity).toEqual(cup.activity);
  });

  test("a follows link between two events is drawn in the later event's thread", async () => {
    const stories = [
      story("news-01", "Fire guts Acme Chemicals plant", 1), story("news-03", "Fire guts Acme Chemicals plant", 2, "More."),
      { ...story("news-02", "Acme Chemicals shares slide after fire", 3), ran_earlier: ["news-01"] },
      story("news-04", "Acme Chemicals shares slide after fire", 4, "More."),
    ];
    const placed = { "news-01": cluster(1), "news-03": cluster(1), "news-02": cluster(2), "news-04": cluster(2) };
    await runTreeJob(harness, { stories, placed, recipe: RECIPE, encode, settings });
    const view = draft(await readFacts(), null, mapOf(stories));
    const later = view.events.find(event => event.links.some(link => link.source_id === cluster(2)))!;
    expect(later.clusters.map(one => one.cluster_id)).toEqual([cluster(1), cluster(2)]);
    expect(later.links).toMatchObject([{ kind: "follows", source_id: cluster(2), target_id: cluster(1) }]);
    expect(view.relation_version).toBe(later.links[0]!.weight_version);
  });

  test("an agreed merge draws the absorbed event into the one that took it, by name", async () => {
    const report = (id: string, title: string, angle: number, hour: number) => story(id, `${title} at ${angle}`, hour);
    const founders = [
      report("news-01", "Regulators probe Zorvex Labs recall", 0, 1), report("news-02", "Zorvex Labs halts sales", 35, 2),
      report("news-05", "Regulators widen Zorvex Labs probe", 1, 5),
    ];
    const widened = [
      ...founders, report("news-03", "Zorvex Labs widens recall", 5, 3), report("news-04", "Zorvex Labs expands recall", 8, 4),
    ];
    const placed = { "news-01": cluster(1), "news-05": cluster(1), "news-02": cluster(2) };
    const widenedInto = { ...placed, "news-03": cluster(2), "news-04": cluster(2) };
    const run = (runId: string, stories: Story[], into: Record<string, string>, confirmed: [string, string][] = []) =>
      runTreeJob(harness, { stories, placed: into, recipe: RECIPE, encode: angled, settings, revise: runId, confirmed });
    await run("run-1", founders, placed);
    await run("run-2", widened, widenedInto);
    const before = draft(await readFacts(), null, mapOf(widened));
    const eventOfCluster = (view: TopicTreeView, id: string) => view.events.find(event =>
      event.clusters.some(one => one.cluster_id === id && one.event_id === event.event_id))!;
    const [absorbed, heir] = [eventOfCluster(before, cluster(1)), eventOfCluster(before, cluster(2))];

    await run("run-3", widened, widenedInto, [[absorbed.event_id, heir.event_id]]);
    const after = draft(await readFacts(), before, mapOf(widened));
    expect(after.changes).toMatchObject([{
      op: "merge", level: "event", from: [{ id: absorbed.event_id, name: absorbed.name }], into: [{ id: heir.event_id }],
    }]);
    expect(after.events.find(event => event.event_id === absorbed.event_id)!.activity).toEqual(absorbed.activity);
    expect(after.events.find(event => event.event_id === heir.event_id)!.reports).toBe(5);
  }, 240_000);
});

/** Facts for one hot event with two reports on the given days. */
const factsOf = (days: readonly string[], changes: ViewFacts["changes"] = []): ViewFacts => ({
  version: "2026-12-28", window: WINDOW, read_at: NOW.toISOString(),
  topics: [{ topic_id: "topic-a", name: "Quakes", named: true }],
  events: [{
    event_id: "event-a", topic_id: "topic-a", also_topic_id: null, name: "Port quake", state: "active", tau_days: 3,
  }],
  clusters: [{ cluster_id: "cluster-a", event_id: "event-a", name: "Quake hits port city" }],
  stories: days.map((day, at) => ({
    story_id: `story-${at}`, cluster_id: "cluster-a", url_key: deriveUrlKey(`https://example.test/${at}`), day,
    created_at: `${day}T06:00:00.000Z`, published_at: `${day}T05:00:00.000Z`, contributes: true,
  })),
  relations: [], changes, event_facts: [],
  lifecycle: { hot: 1, emerging: 0, active: 1, fading: 0, recovered: 0, retired: 0 },
});

test("an event's answers name who states each disagreeing value, say unknown, and keep the last why and how", () => {
  const facts = factsOf(["2026-12-22", "2026-12-23"]);
  facts.event_facts = [{
    event_id: "event-a", who: [{ value: "Port Authority", story_ids: ["story-0", "story-1"] }], what: [], whom: [],
    where: [], when: [{ value: "2026-12-20", story_ids: ["story-0"] }, { value: "2026-12-21", story_ids: ["story-1"] }],
  }];
  const map = mapOf([0, 1].map(at => ({ ...story(`story-${at}`, "Quake", 1), source_name: ["Wire", "Daily"][at]! })));
  const answersOf = (previous: TopicTreeView | null, shown = map) => draftViewLineage({
    facts, map: shown, previous, names: nameViewRecords(facts, shown, previous), changes: [],
    days: ["2026-12-24"], settings: TREE, window_days: 14,
  }).events[0]!.five_w1h.map(answer => [answer.ask, answer.text]);
  const held: [string, string][] = [
    ["who", "Port Authority"], ["what", "unknown"], ["whom", "unknown"], ["where", "unknown"],
    ["when", "2026-12-20 (Wire); 2026-12-21 (Daily)"], ["why", "unknown"], ["how", "unknown"],
  ];
  // The map holds the event unexplained, so why and how are unknown.
  const inMap = mapOf(map.stories, { events: [{ event_id: "event-a", digest: null, explanation: null }] as never });
  expect(answersOf(null, inMap)).toEqual(held);
  // An event the window's map left out keeps the why and how the last view had.
  const previous = { days: ["2026-12-23"], topics: [], events: [{
    event_id: "event-a", topic_id: "topic-a", name: "Port quake", state: "active", half_life_days: 2, reports: 2,
    activity: [1], states: [], five_w1h: [{ ask: "why", text: "A fault slipped." }], clusters: [],
    clusters_left_out: 0, links: [],
  }] } as unknown as TopicTreeView;
  expect(answersOf(previous)).toEqual(held.map(([ask, text]) => [ask, ask === "why" ? "A fault slipped." : text]));
});

test("a retired event keeps its recorded days and thins to a hairline on the day it went dormant", () => {
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
  const held: TopicTreeView["events"][number] = {
    event_id: "event-old", topic_id: "topic-a", also_in: null, name: "Old strike", state: "fading", half_life_days: 2,
    reports: 3, activity: [1.2, 0.8, 0.6, 0.4], states: [{ from: "2026-12-21", state: "fading" }], five_w1h: [],
    clusters: [], clusters_left_out: 0, links: [],
  };
  const previous = {
    days: ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"], events: [held], topics: [],
  } as unknown as TopicTreeView;
  const facts = factsOf(["2026-12-22", "2026-12-23"], [{
    change_id: "change-1", op: "dormant", level: "event", subject_id: "event-old", from_ids: [], to_ids: [],
    weight: null, evidence: {}, reason: "its activity faded", rule_version: "life-test",
    decided_at: "2026-12-23T23:30:00.000Z",
  }]);
  const { topics, events } = draftViewLineage({
    facts, map: mapOf([]), previous, names: nameViewRecords(facts, mapOf([]), previous), changes: [], days,
    settings: TREE, window_days: 14,
  });
  const old = events.find(event => event.event_id === "event-old")!;
  expect(old.activity).toEqual([0.8, 0.6, 0.4, null]);
  expect(old.states).toEqual([{ from: "2026-12-21", state: "fading" }, { from: "2026-12-23", state: "dormant" }]);
  expect(old.state).toBe("dormant");
  // Ranked by activity over the view's days; the topic's line adds both.
  expect(events.map(event => event.event_id)).toEqual(["event-a", "event-old"]);
  expect(topics).toMatchObject([{ topic_id: "topic-a", name: "Quakes", events: 2 }]);
  expect(topics[0]!.activity[0]).toBe(0.8);
});

test("a merged topic keeps its line after its heir, and merged events are named by what moved or left out", () => {
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
  const previous = {
    days: days.slice(0, 3), events: [], topics: [
      { topic_id: "topic-a", name: "Quakes", activity: [1, 1, 1], events: 1 },
      { topic_id: "topic-b", name: "Tremors", activity: [0.5, 0.4, 0.3], events: 1 },
    ],
  } as unknown as TopicTreeView;
  const merge = (id: string, level: "event" | "topic", from: string, into: string, evidence = {}) => ({
    change_id: id, op: "merge" as const, level, subject_id: into, from_ids: [from], to_ids: [into], weight: null,
    evidence, reason: "they tell one thing", rule_version: "merge-test", decided_at: "2026-12-24T11:00:00.000Z",
  });
  const facts = factsOf(["2026-12-22", "2026-12-23"], [
    merge("change-topic", "topic", "topic-b", "topic-a"),
    merge("change-moved", "event", "event-small", "event-a", { story_cluster_ids: ["cluster-a"] }),
    merge("change-unseen", "event", "event-gone", "event-a"),
  ]);
  const names = nameViewRecords(facts, mapOf([]), previous);
  const changes = draftViewChanges(facts, names, days);
  expect(changes.map(one => [one.change_id, one.from[0]!.name])).toEqual([
    ["change-moved", "Quake hits port city"], ["change-topic", "Tremors"],
  ]);
  const { topics } = draftViewLineage({
    facts, map: mapOf([]), previous, names, changes, days, settings: TREE, window_days: 14,
  });
  expect(topics.map(topic => topic.topic_id)).toEqual(["topic-a", "topic-b"]);
  expect(topics[1]).toMatchObject({ name: "Tremors", events: 0, activity: [0.5, 0.4, 0.3, 0] });
});

test("a merged event's recorded days are not added again to the topic that already holds its stories", () => {
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
  const listed = (event_id: string, activity: number[]): TopicTreeView["events"][number] => ({
    event_id, topic_id: "topic-a", also_in: null, name: event_id, state: "active", half_life_days: 2, reports: 2,
    activity, states: [{ from: days[0]!, state: "active" }], five_w1h: [], clusters: [], clusters_left_out: 0,
    links: [],
  });
  const merge = (from: string, into: string) => ({
    change_id: `merge-${from}`, op: "merge" as const, level: "event" as const, subject_id: into, from_ids: [from],
    to_ids: [into], weight: null, evidence: {}, reason: "they tell one thing", rule_version: "merge-test",
    decided_at: "2026-12-23T11:00:00.000Z",
  });
  // b merged into x, which merged into the live event a; e merged into d, which has since left the hot tree.
  const facts = factsOf(["2026-12-22", "2026-12-23"], [
    merge("event-b", "event-x"), merge("event-x", "event-a"), merge("event-e", "event-d"),
  ]);
  const lineage = (events: TopicTreeView["events"]) => {
    const previous = {
      generated_at: "2026-12-23T12:00:00.000Z", days: days.slice(0, 3), topics: [], events,
    } as unknown as TopicTreeView;
    const names = nameViewRecords(facts, mapOf([]), previous);
    return draftViewLineage({
      facts, map: mapOf([]), previous, names, changes: draftViewChanges(facts, names, days), days,
      settings: TREE, window_days: 14,
    });
  };
  const survivor = listed("event-d", [0.5, 0.4, 0.3]);
  const alone = lineage([survivor]);
  const merged = lineage([listed("event-b", [1, 0.8, 0.6]), survivor, listed("event-e", [0.2, 0.2, 0.2])]);
  expect(merged.events.map(event => event.event_id).sort()).toEqual(["event-a", "event-b", "event-d", "event-e"]);
  expect(merged.topics[0]!.activity).toEqual(alone.topics[0]!.activity);
});

test("the lineage keeps an event's second topic until that topic merges away or becomes the primary", () => {
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
  const held = (event_id: string, topic_id: string, second: string): TopicTreeView["events"][number] => ({
    event_id, topic_id, also_in: { id: second, name: second }, name: event_id, state: "active",
    half_life_days: 2, reports: 2, activity: [1, 0.8, 0.6], states: [], five_w1h: [], clusters: [],
    clusters_left_out: 0, links: [],
  });
  const previous = {
    generated_at: "2026-12-23T12:00:00.000Z", days: days.slice(0, 3), topics: [],
    events: [held("event-merged", "topic-c", "topic-b"), held("event-swallowed", "topic-d", "topic-c"),
      held("event-moved", "topic-b", "topic-c")],
  } as unknown as TopicTreeView;
  const merge = (from: string, into: string) => ({
    change_id: `merge-${from}`, op: "merge" as const, level: "topic" as const, subject_id: into, from_ids: [from],
    to_ids: [into], weight: null, evidence: {}, reason: "they tell one thing", rule_version: "merge-test",
    decided_at: "2026-12-24T11:00:00.000Z",
  });
  const facts = factsOf(["2026-12-22", "2026-12-23"], [merge("topic-b", "topic-a"), merge("topic-d", "topic-c")]);
  facts.topics.push({ topic_id: "topic-c", name: "Trade", named: true });
  facts.events[0]!.also_topic_id = "topic-c";
  const names = nameViewRecords(facts, mapOf([]), previous);
  const { events } = draftViewLineage({
    facts, map: mapOf([]), previous, names, changes: draftViewChanges(facts, names, days), days,
    settings: TREE, window_days: 14,
  });
  expect(Object.fromEntries(events.map(event => [event.event_id, event.also_in?.id ?? null]))).toEqual({
    "event-a": "topic-c", "event-merged": null, "event-swallowed": null, "event-moved": "topic-c",
  });
});

test("a second topic takes tonight's name, and goes once it has only a keyword title or is gone", () => {
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
  const held = (second: string): TopicTreeView["events"][number] => ({
    event_id: `event-${second}`, topic_id: "topic-a", also_in: { id: `topic-${second}`, name: "Old name" },
    name: second, state: "active", half_life_days: 2, reports: 2, activity: [1, 0.8, 0.6], states: [], five_w1h: [],
    clusters: [], clusters_left_out: 0, links: [],
  });
  const previous = {
    generated_at: "2026-12-23T12:00:00.000Z", days: days.slice(0, 3),
    topics: [{ topic_id: "topic-gone", name: "Old name", activity: [1, 1, 1], events: 1 }],
    events: ["renamed", "keyword", "reset", "gone"].map(held),
  } as unknown as TopicTreeView;
  const facts = factsOf(["2026-12-22", "2026-12-23"]);
  facts.topics.push({ topic_id: "topic-renamed", name: "New name", named: true },
    { topic_id: "topic-keyword", name: "port, quake", named: false },
    { topic_id: "topic-reset", name: "Old name", named: true });
  facts.events[0]!.also_topic_id = "topic-keyword";
  // Naming the map again can leave a topic its keyword title after the tree was read.
  const map = mapOf([], { topics: [{
    topic_key: "topic-reset", label: "port, quake", label_reason: "not_labelled", keywords: [],
  } as unknown as ViewMap["topics"][number]] });
  const names = nameViewRecords(facts, map, previous);
  const { events } = draftViewLineage({
    facts, map, previous, names, changes: draftViewChanges(facts, names, days), days, settings: TREE, window_days: 14,
  });
  expect(Object.fromEntries(events.map(event => [event.event_id, event.also_in?.name ?? null]))).toEqual({
    "event-a": null, "event-renamed": "New name", "event-keyword": null, "event-reset": null, "event-gone": null,
  });
});

test("a view written before events had second topics still reads", () => {
  const read = TopicTreeViewSchema.parse({
    version: "2026-12-27", generated_at: NOW.toISOString(), run_id: "1", days: ["2026-12-24"], relation_version: null,
    topics: [{ topic_id: null, name: "No topic yet", activity: [1], events: 1 }],
    events: [{
      event_id: "event-a", topic_id: null, name: "Port quake", state: "active", half_life_days: 2, reports: 2,
      activity: [1], states: [], five_w1h: [], clusters: [], clusters_left_out: 0, links: [],
    }],
    changes: [], cluster_days: [],
  });
  expect(read.events[0]!.also_in).toBeNull();
});

const reportOf = (id: string, clusterId: string, day = "2026-12-24") => ({
  story_id: id, cluster_id: clusterId, url_key: deriveUrlKey(`https://example.test/${id}`), day,
  created_at: `${day}T0${id.at(-1)}:00:00.000Z`, published_at: `${day}T0${id.at(-1)}:00:00.000Z`, contributes: true,
});

const pairOf = (caseId: string, a: string, b: string, answer: string, agreed = true) => ({
  row: { case_id: caseId, task: "same_occurrence" as const, planted_expected: null,
    subject_ids: [{ story_key: deriveUrlKey(`https://example.test/${a}`) },
      { story_key: deriveUrlKey(`https://example.test/${b}`) }] },
  verdict: [caseId, { answer, readings_agree: agreed }] as const,
});

const markDay = (stories: ReturnType<typeof reportOf>[], asked: ReturnType<typeof pairOf>[]) => {
  const facts = { ...factsOf([]), stories };
  return markDayClusters({
    facts, map: mapOf(stories.map(row => ({ ...story(row.story_id, `Report ${row.story_id}`, 1), date: row.day }))),
    names: nameViewRecords(facts, mapOf([]), null),
    judged: { cases: asked.map(one => one.row), answers: new Map(asked.map(one => one.verdict)) },
    dates: ["2026-12-24"], limits: { clusters: 10, reports: 10 },
  })[0]!;
};

test("each report of a day's cluster carries the judge's answer, and missed groups are listed", () => {
  const stories = [
    reportOf("s1", "big"), reportOf("s2", "big"), reportOf("s3", "big"), reportOf("s4", "big"),
    reportOf("s5", "alone-1"), reportOf("s6", "alone-2"), reportOf("s7", "alone-3"),
  ];
  const day = markDay(stories, [
    pairOf("c1", "s1", "s2", "YES"), pairOf("c2", "s1", "s3", "NO"), pairOf("c3", "s2", "s5", "YES"),
    pairOf("c4", "s6", "s7", "YES"), pairOf("c5", "s1", "s4", "NO", false),
  ]);
  expect(day!.clusters).toHaveLength(1);
  expect(day!.clusters[0]!.reports.map(row => [row.story_id, row.mark])).toEqual([
    ["s1", "agreed"], ["s2", "agreed"], ["s3", "intruder"], ["s4", "unjudged"], ["s5", "missing"],
  ]);
  expect(day!.missed_groups.map(group => group.map(row => row.story_id))).toEqual([["s6", "s7"]]);
  expect(day!.stood_alone).toBe(3);
});

test("a disputed cluster's central report is not marked agreed when no verdict involves it", () => {
  const stories = [reportOf("s1", "big"), reportOf("s2", "big"), reportOf("s3", "big")];
  const day = markDay(stories, [pairOf("c1", "s2", "s3", "NO")]);
  expect(day.clusters[0]!.reports.map(row => [row.story_id, row.mark])).toEqual([
    ["s1", "unjudged"], ["s2", "unjudged"], ["s3", "unjudged"],
  ]);
});

test("a judge history that cannot be read leaves the view unmarked instead of failing the run", async () => {
  expect(await readJudgedAnswers(join(repository, "backend/var/topic-tree-test", randomUUID()), "2026-12-24", 7))
    .toBeNull();
});

describe("landing the view", () => {
  const home = join(repository, "backend/var/topic-tree-test", randomUUID());
  const origin = join(home, "origin.git");
  const checkout = join(home, "checkout");
  const git = (cwd: string, ...args: string[]) => {
    const done = Bun.spawnSync(["git", ...args], { cwd });
    if (done.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${done.stderr.toString()}`);
    return done.stdout.toString().trim();
  };

  beforeAll(async () => {
    await mkdir(checkout, { recursive: true });
    git(home, "init", "--bare", "--initial-branch=main", origin);
    git(checkout, "init", "--initial-branch=main");
    git(checkout, "config", "user.name", "tester");
    git(checkout, "config", "user.email", "tester@example.invalid");
    git(checkout, "config", "commit.gpgsign", "false");
    await writeFile(join(checkout, "README.md"), "scratch\n");
    git(checkout, "add", "README.md");
    git(checkout, "commit", "-q", "-m", "first");
    git(checkout, "remote", "add", "origin", origin);
    git(checkout, "push", "-q", "origin", "main");
  });
  afterEach(() => rm(join(home, "telemetry"), { recursive: true, force: true }));
  afterAll(() => rm(home, { recursive: true, force: true }));

  const view = (runId: string): TopicTreeView => TopicTreeViewSchema.parse({
    version: "2026-12-27", generated_at: NOW.toISOString(), run_id: runId, days: ["2026-12-24"],
    relation_version: null, topics: [], events: [], changes: [], cluster_days: [],
  });
  const land = async (runId: string) => {
    const telemetryRoot = join(home, "telemetry");
    await mkdir(telemetryRoot, { recursive: true });
    await writeFile(join(telemetryRoot, DRAFT_VIEW_FILE), JSON.stringify(view(runId)));
    git(checkout, "pull", "-q", "origin", "main");
    return landTopicView({
      root: checkout, telemetryRoot, runId, head: git(checkout, "rev-parse", "HEAD"),
      committer: { name: "tester", email: "tester@example.invalid" },
      retry: {
        deadline_seconds: { default: 60 }, base_step_seconds: 1, ceiling_seconds: 1, ceiling_after: 1,
        minimum_confirm_seconds: 30,
      },
    });
  };
  const onMain = () => JSON.parse(git(home, "--git-dir", origin, "show", `main:${TOPIC_TREE_VIEW_PATH}`));

  test("adds the first view and replaces it on a later run, and the next view reads it back", async () => {
    expect((await land("run-1"))!.status).toBe("landed");
    expect(onMain().run_id).toBe("run-1");
    expect((await land("run-2"))!.status).toBe("landed");
    expect(onMain().run_id).toBe("run-2");
    git(checkout, "pull", "-q", "origin", "main");
    expect((await readPreviousView(checkout))!.run_id).toBe("run-2");
    expect(JSON.parse(await readFile(join(checkout, TOPIC_TREE_VIEW_PATH), "utf8")).run_id).toBe("run-2");
  });
});
