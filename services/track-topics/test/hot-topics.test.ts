/** A topic turns hot on its own usual activity and distinct outlets, pills its stories, and the gate waits for proof. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  type TopicMetricsRow, type TopicTreeCasesRow, type TopicTreeVerdictsRow, type TreeJudgeTask,
  type TreeSubjectRole,
} from "@idhazh/common-contracts";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { addCluster, emptyTree, placeStory } from "../src/declare-topic-tree";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { decidePillGate } from "../src/open-pill-gate";
import { rankHotTopics, type RankInput } from "../src/rank-hot-topics";

const root = join(import.meta.dir, "../../..");
const settings = await loadTrackTopicsSettings(root);
const registry = await loadMetricRegistry(root);
const HOUR_MS = 3_600_000;
const NOW = new Date("2026-12-27T00:00:00Z");
const hot = { ...settings.hot, max_home_share: 1 };
const TOPIC = "topic-chips";
const OUTLETS = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta"];
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * HOUR_MS).toISOString();

type Report = { hoursAgo: number; outlet: string; text?: string | undefined };
type EventOf = { reports: Report[]; name?: string; topic?: null | "other"; also?: true | undefined; weight?: number };

/** A tree of one topic, "Chip Exports", with each event's reports in one story cluster, and their published stories. */
function world(events: EventOf[], name = "Chip Exports") {
  const tree = emptyTree();
  const stories: Story[] = [];
  tree.topics.set(TOPIC, {
    id: TOPIC, name, created_at: at(600), centroid: [], assign_threshold: 0.5, first_seen: "2026-12-01", keywords: [],
    summary: null, label_reason: null, named_after: [], runs_seen: 3, fitted_on: "2026-12-20",
  });
  events.forEach((event, e) => {
    const [eventId, clusterId] = [`event-${e}`, `cluster-${e}`];
    const topicId = event.topic === null ? null : event.topic ?? TOPIC;
    tree.events.set(eventId, {
      id: eventId, topic_id: topicId, ...event.also ? { also_in: TOPIC } : {},
      topic_weight: event.topic === null ? null : { value: event.weight ?? 0.9, version: "v" },
      name: event.name ?? null, created_at: at(600), last_report_at: at(600), state: "active", founder_story_id: `${e}-0`,
      founder_cluster_id: clusterId, recent: [], names: [], named_after: [], digest_named: false, weighed: true,
      cluster_ids: new Set(),
    });
    addCluster(tree, {
      id: clusterId, event_id: eventId, name: null, created_at: at(600), last_report_at: at(600),
      contributions: event.reports.length, weight: null,
    });
    event.reports.forEach((report, r) => {
      const id = `${e}-${r}`;
      const observed = at(report.hoursAgo);
      const title = report.text ?? `Chip exports news ${e} of ${r}`;
      placeStory(tree, {
        id, cluster_id: clusterId, created_at: observed, published_at: observed, day: observed.slice(0, 10),
        url_key: sha(id), text_sha: sha(report.text ?? id), contributes: true, names: [],
      });
      stories.push({
        story_id: id, date: observed.slice(0, 10), published_at: observed, source_id: report.outlet,
        source_name: `${report.outlet} - World`, title, summary: title, url: `https://example.test/${id}`,
        same_story_as: null, ran_earlier: [],
      });
    });
  });
  return { tree, stories };
}

const rank = (held: ReturnType<typeof world>, changed: Partial<RankInput> = {}) => rankHotTopics({
  ...held, to: "2026-12-26", countedAt: NOW, settings: { hot, tree: settings.tree, labels: settings.labels },
  hotTopics: new Set(), refusedNames: [], ...changed,
});

/** Five single-report events in the last two days, after one report ten days before. */
const surge = (outletOf: (index: number) => string = index => OUTLETS[index]!, text?: string): EventOf[] => [
  ...[4, 12, 20, 28, 36].map((hoursAgo, index) => ({ reports: [{ hoursAgo, outlet: outletOf(index), text }] })),
  { reports: [{ hoursAgo: 240, outlet: "Zeta" }] },
];

test("a topic over its usual activity with five outlets pills its recent stories", () => {
  const ranked = rank(world(surge()));
  expect(ranked.entries).toEqual([{
    entry_id: TOPIC, kind: "topic", name: "Chip Exports", window_hours: 48, reports: 5, outlets: 5,
    reports_before: 0, outlets_before: 0,
  }]);
  expect(ranked.stories.map(story => [story.item_id, story.entry_id]).sort())
    .toEqual([["0-0", TOPIC], ["1-0", TOPIC], ["2-0", TOPIC], ["3-0", TOPIC], ["4-0", TOPIC]]);
  expect(ranked.home).toEqual({ date: "2026-12-26", stories: 3, pilled: 3 });
});

test("copies from one outlet, or one wire story carried by five, make no topic hot", () => {
  expect(rank(world(surge(() => "Alpha"))).entries).toEqual([]);
  expect(rank(world(surge(undefined, "Chip exports wire report"))).stories).toEqual([]);
});

test("a hot topic stays hot down to the exit ratio, and a steady topic never turns hot", () => {
  // A report every twelve hours for twenty days keeps activity near its own usual level.
  const steady = world(Array.from({ length: 40 }, (_, index) =>
    ({ reports: [{ hoursAgo: 6 + 12 * index, outlet: OUTLETS[index % 5]! }] })));
  const held = { settings: { hot: { ...hot, exit_ratio: 0.8 }, tree: settings.tree, labels: settings.labels } };
  expect(rank(steady, held).entries).toEqual([]);
  expect(rank(steady, { ...held, hotTopics: new Set([TOPIC]) }).entries.map(entry => entry.entry_id)).toEqual([TOPIC]);
  expect(rank(steady, { hotTopics: new Set([TOPIC]) }).entries).toEqual([]);
});

test("an event eight outlets report in a day is hot by itself, under its own headline", () => {
  const dam = (outlets: number): EventOf[] => [{ topic: null, name: "Dam bursts near Alba",
    reports: OUTLETS.slice(0, outlets).map((outlet, index) => ({ hoursAgo: 1 + index, outlet })) }];
  expect(rank(world(dam(7))).entries).toEqual([]);
  const ranked = rank(world(dam(8)));
  expect(ranked.entries.map(entry => [entry.kind, entry.name, entry.window_hours, entry.outlets]))
    .toEqual([["event", "Dam bursts near Alba", 24, 8]]);
  expect(ranked.stories.map(story => story.entry_id)).toEqual(Array<string>(8).fill("event-0"));
});

test("a hot event's stories take a day's pills before routine stories of its own hot topic", () => {
  const dam: EventOf = { name: "Dam bursts near Alba",
    reports: OUTLETS.map((outlet, index) => ({ hoursAgo: 1 + index, outlet })) };
  // The newest day shows the event's eight reports and three routine ones, so two pills fit.
  const ranked = rank(world([dam, ...surge()]),
    { settings: { hot: { ...hot, max_home_share: 0.2 }, tree: settings.tree, labels: settings.labels } });
  expect(ranked.entries.map(entry => entry.kind).sort()).toEqual(["event", "topic"]);
  expect(ranked.stories.map(story => story.entry_id)).toEqual(["event-0", "event-0"]);
});

test("a story wears the pill of its event's second topic, whose own counts stay those of its primary events", () => {
  const second: EventOf = { topic: "other", also: true, reports: [{ hoursAgo: 2, outlet: "Eta" }] };
  const ranked = rank(world([...surge(), second]));
  expect(ranked.entries).toEqual(rank(world(surge())).entries);
  expect(ranked.stories.find(story => story.item_id === "6-0")?.entry_id).toBe(TOPIC);
  expect(rank(world([...surge(), { ...second, also: undefined }])).stories.map(story => story.item_id))
    .not.toContain("6-0");
});

test("a young topic, whose usual activity is zero, stays hot only while a report is in the window", () => {
  const quiet = world([72, 84, 96, 108, 119].map((hoursAgo, index) =>
    ({ reports: [{ hoursAgo, outlet: OUTLETS[index]! }] })));
  const ranked = rank(quiet, { hotTopics: new Set([TOPIC]) });
  expect(ranked.entries).toEqual([]);
  expect(ranked.stories).toEqual([]);
});

test("only a checked name pills, and only on events that sit confidently in the topic", () => {
  expect(rank(world(surge()), { refusedNames: ["Export Chips"] }).entries).toEqual([]);
  expect(rank(world(surge(), "Chip Tariffs")).entries).toEqual([]);
  const events = surge().map((event, index) => index === 0 ? { ...event, weight: 0.4 } : event);
  expect(rank(world(events)).stories.map(story => story.item_id).sort()).toEqual(["1-0", "2-0", "3-0", "4-0"]);
});

test("one day's pills are capped by its share of shown stories, and a folded copy counts for neither", () => {
  const held = world(surge());
  held.stories[1]!.same_story_as = held.stories[0]!.story_id;
  const ranked = rank(held, { settings: { hot: { ...hot, max_home_share: 0.5 }, tree: settings.tree, labels: settings.labels } });
  expect(ranked.stories.map(story => story.item_id)).toEqual(["0-0", "3-0"]);
  expect(ranked.home).toEqual({ date: "2026-12-26", stories: 2, pilled: 1 });
});

const day = (back: number) => new Date(NOW.getTime() - back * 24 * HOUR_MS).toISOString().slice(0, 10);
const treeRow = (back: number, broken = 0) => ({
  date: day(back), metric_id: "events_across_topics", population: "live", numerator: broken, denominator: 10,
}) as TopicMetricsRow;
const caseRow = (case_id: string, task: TreeJudgeTask, roles: TreeSubjectRole[], name: string | null,
  expected: string | null = null) => ({
  date: day(1), run_id: `${day(1)}-1`, case_id, task, day_gap: 0, sampling_probability: 1, window: "live",
  planted_expected: expected, features: [], topic_name: name,
  subject_ids: roles.map(role => ({ story_key: sha(`${case_id}${role}`), day: day(1), role, story_cluster_id: "c", event_id: "e" })),
}) as unknown as TopicTreeCasesRow;
const verdict = (run_id: string, case_id: string, answer: string) => ({
  date: day(1), run_id, case_id, judge_model: "judge-a", answer, answer_swapped: answer, readings_agree: true,
}) as unknown as TopicTreeVerdictsRow;

/** `answered` pilled stories judged, `right` of them YES, on a night that passed its planted case. */
function evidence(answered: number, right: number, planted = "YES") {
  const pills = Array.from({ length: answered }, (_, index) => caseRow(`pill-${index}`, "pill_check",
    ["new_report", "member"], "Chip Exports"));
  return {
    cases: [caseRow("planted-pair", "same_occurrence", [], null, "YES"), ...pills],
    verdicts: [verdict("night", "planted-pair", planted),
      ...pills.map((row, index) => verdict("night", row.case_id, index < right ? "YES" : "NO"))],
  };
}

const gateOf = (rows: TopicMetricsRow[], answered: number, right: number, planted = "YES") =>
  decidePillGate({ rows, ...evidence(answered, right, planted), registry, hot: settings.hot }).gate;

test("the pill opens only after fourteen clean days and enough judged stories at the precision floor", () => {
  const clean = Array.from({ length: 14 }, (_, back) => treeRow(back));
  expect(gateOf(clean, 30, 27)).toEqual({ open: true, clean_days: 14, judged_stories: 30, judged_precision: 0.9 });
  expect(gateOf(clean, 30, 26).open).toBe(false);
  expect(gateOf(clean, 29, 29).open).toBe(false);
  expect(gateOf([treeRow(3, 1), ...clean.filter((_, back) => back !== 3)], 30, 30))
    .toMatchObject({ open: false, clean_days: 3 });
  // A night without measurements is not a broken one.
  expect(gateOf([...clean.filter((_, back) => back !== 5), treeRow(14)], 30, 30).open).toBe(true);
  expect(gateOf(clean, 30, 30, "NO")).toMatchObject({ open: false, judged_stories: 0, judged_precision: null });
});

test("a name its topic's held-out headlines miss at least as often as they fit it is refused", () => {
  const rows = ["a", "b", "c"].map(id => caseRow(id, "name_coverage", ["held_out"], "Chip Exports"));
  const foil = caseRow("d", "name_coverage", ["foil"], "River Flooding");
  const answer = (id: string, value: string) => verdict("night", id, value);
  const { refusedNames } = decidePillGate({
    rows: [], registry, hot: settings.hot,
    cases: [caseRow("planted-pair", "same_occurrence", [], null, "YES"), ...rows, foil],
    verdicts: [answer("planted-pair", "YES"), answer("a", "NO"), answer("b", "NO"), answer("c", "YES"), answer("d", "YES")],
  });
  expect(refusedNames).toEqual(["Chip Exports"]);
});
