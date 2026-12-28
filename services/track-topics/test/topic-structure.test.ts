import { expect, test } from "bun:test";
import { assignThreshold, assignTopic } from "../src/assign-story-topics";
import { carryEventDigests } from "../src/carry-event-digests";
import { meanDirection } from "../src/compare-vectors";
import type { PreviousTopicMap, Recipe, Story, StoryEvent } from "../src/declare-topic-contracts";
import { emptyTree, type TopicTree } from "../src/declare-topic-tree";
import { groupStoryReports } from "../src/group-story-reports";
import { joinStoryCluster } from "../src/join-story-cluster";
import { matchTopics } from "../src/match-topic-keys";
import { measureEventActivity } from "../src/measure-event-activity";
import { planTopicRun } from "../src/plan-topic-run";
import { nextEventState, type EventState } from "../src/set-event-state";

const story = (id: string, links: Partial<Pick<Story, "same_story_as" | "ran_earlier">> = {}): Story => ({
  story_id: id, date: "2026-12-20", published_at: null, source_id: "wire", source_name: "Wire",
  title: id, summary: id, url: "https://example.test/story", same_story_as: null, ran_earlier: [], ...links,
});

test("published links join same-day and earlier-day reports, and links outside the window are ignored", () => {
  const groups = groupStoryReports([
    story("a"), story("b", { same_story_as: "a" }), story("c", { ran_earlier: ["b", "gone"] }), story("d"),
  ]);
  expect(groups.map(members => members.map(member => member.story_id).sort())).toEqual([["a", "b", "c"], ["d"]]);
});

test("a new story joins the nearest topic only above that topic's own cut-off", () => {
  const topics = [
    { topic_id: 0, centroid: [1, 0], assign_threshold: assignThreshold([0.9, 0.95, 0.99], 5, 0.5) },
    { topic_id: 1, centroid: [0, 1], assign_threshold: 0.5 },
  ];
  expect(assignTopic([1, 0.1], topics).topic_id).toBe(0);
  expect(assignTopic([0.8, 0.6], topics).topic_id).toBe(1);
  expect(assignTopic([-1, -1], topics).topic_id).toBe(-1);
});

test("a run refits without a usable saved map, on a recipe change, drift or age, and otherwise updates", () => {
  const recipe: Recipe = {
    encoder_model: "m", encoder_revision: "r", preset_sha256: "s", topic_prefix: "t", event_prefix: "e",
    settings_version: "v",
  };
  const saved = { recipe, topics: [{}], refit_due: false, fitted_on: "2026-12-20" } as unknown as PreviousTopicMap;
  const plan = (previous: PreviousTopicMap | null, extra: { mode?: "auto" | "fit" | "update"; day?: string } = {}) =>
    planTopicRun({ previous, mode: extra.mode ?? "auto", recipe, day: extra.day ?? "2026-12-21", fitEveryDays: 7 });
  expect(plan(null)).toBe("first_run");
  expect(plan({ ...saved, recipe: { ...recipe, preset_sha256: "other" } })).toBe("recipe_changed");
  expect(plan(saved)).toBeNull();
  expect(plan(saved, { day: "2026-12-27" })).toBe("scheduled");
  expect(plan({ ...saved, refit_due: true })).toBe("drift");
  expect(plan({ ...saved, refit_due: true }, { mode: "update" })).toBeNull();
  expect(plan(saved, { mode: "fit" })).toBe("requested");
});

test("a refitted topic keeps its key only when most of the stories both runs held agree", () => {
  const saved = [["a", "b", "c", "d"], ["e", "f", "g"]];
  const fitted = [["e", "f", "g", "new"], ["a", "b", "x"], ["c", "d", "y"]];
  const shared = new Set(["a", "b", "c", "d", "e", "f", "g"]);
  const matches = matchTopics(fitted, saved, shared, { match_overlap: 0.5, match_min_shared: 3 });
  // The first fitted topic continues the second saved one; no half of the split keeps the other's key.
  expect(matches).toEqual([{ saved: 1, overlap: 1 }, null, null]);
});

test("a saved digest or explanation is kept until its event gains a report or loses one it read", () => {
  const event = (
    story_ids: string[], digest: StoryEvent["digest"] = null, explanation: StoryEvent["explanation"] = null,
  ): StoryEvent => ({
    event_id: `event-${story_ids[0]}`, topic_id: -1, group_ids: story_ids, central_group_id: story_ids[0]!, story_ids,
    source_count: 1, first_published_at: null, last_published_at: null, digest, explanation,
  });
  const digest = { report_story_ids: ["a", "b"] } as NonNullable<StoryEvent["digest"]>;
  const explanation = { why: "A storm hit.", how: null, report_story_ids: ["a", "c"], reasons: [] };
  const saved = [event(["a", "b", "c"], digest, explanation)];
  const kept = (ids: string[]) => {
    const [held] = carryEventDigests([event(ids)], saved);
    return [held!.digest !== null, held!.explanation !== null];
  };
  expect([kept(["a", "b", "c"]), kept(["a", "b"]), kept(["a", "b", "d"]), kept(["a", "c"])])
    .toEqual([[true, true], [true, false], [false, false], [false, true]]);
});

const TAU = { tau_median_multiple: 3, tau_prior_gaps: 3, tau_min_days: 1, tau_max_days: 30 };
const STATES = {
  active_enter: 1.5, active_exit: 0.5, dormant_below: 0.05, dormant_after_days: 15, dormant_after_taus: 3,
};
const at = (day: number) => Date.parse("2026-10-01T06:00:00Z") + day * 86_400_000;

/** One event per entry, each report on the given day after 2026-10-01; a negative day is a copy of that day. */
function treeOf(events: Record<string, number[]>): TopicTree {
  const tree = emptyTree();
  for (const [id, days] of Object.entries(events)) {
    const reports = days.map((day, index) => {
      const instant = new Date(at(Math.abs(day))).toISOString();
      return {
        id: `${id}-${index}`, cluster_id: `${id}-c`, created_at: instant, published_at: instant,
        day: instant.slice(0, 10), url_key: `${id}-${index}`, text_sha: `${id}-${index}`, contributes: day >= 0,
        names: [],
      };
    });
    tree.events.set(id, {
      id, topic_id: null, topic_weight: null, name: id, created_at: reports[0]!.created_at,
      last_report_at: reports.at(-1)!.published_at, state: null, founder_story_id: `${id}-0`,
      founder_cluster_id: `${id}-c`, recent: [], names: [], named_after: [], digest_named: false, weighed: false,
      cluster_ids: new Set([`${id}-c`]),
    });
    tree.clusters.set(`${id}-c`, {
      id: `${id}-c`, event_id: id, name: id, created_at: reports[0]!.created_at, last_report_at: reports[0]!.published_at,
      contributions: reports.length, weight: null, story_ids: new Set(reports.map(report => report.id)),
    });
    for (const report of reports) tree.stories.set(report.id, report);
  }
  return tree;
}

/** The weekly event's state on each day, as daily runs would leave it. */
function followDaily(days: number[], until: number) {
  const states: string[] = [];
  let state: EventState | null = null;
  for (let day = 0; day <= until; day += 1) {
    const reported = days.filter(report => report <= day);
    // Two other events report daily, so the corpus median gap is one day.
    const daily = Array.from({ length: day + 1 }, (_, index) => index);
    const tree = treeOf({ weekly: reported, daily, other: daily });
    state = nextEventState(state, measureEventActivity(tree, at(day) + 3_600_000, TAU).get("weekly")!, STATES);
    states.push(state);
  }
  return states;
}

test("an event reported weekly stays hot between reports, and goes dormant only after a long silence", () => {
  const states = followDaily([0, 7, 14, 21, 28], 100);
  expect(states.slice(14, 44)).toEqual(Array(30).fill("active"));
  const dormant = states.indexOf("dormant");
  expect(dormant).toBeGreaterThan(28 + 15);
  expect(states.slice(28, dormant)).toContain("fading");
  expect(states.slice(0, dormant)).not.toContain("dormant");
});

test("a state near a threshold does not flip back and forth", () => {
  const follow = (start: EventState | null, activities: number[]) => activities.reduce<EventState[]>((states, activity) =>
    [...states, nextEventState(states.at(-1) ?? start, { activity, tau_days: 3, silence_days: 1, last_day: null }, STATES)],
  []);
  expect(follow("emerging", [1.4, 1.5, 1.4, 0.6, 1.6, 0.5, 0.49, 1.4, 0.6]))
    .toEqual(["emerging", "active", "active", "active", "active", "active", "fading", "fading", "fading"]);
  expect(follow("fading", [1.5])).toEqual(["active"]);
  // Faded and silent is dormant, unless the run still shows one of its stories.
  const faded = { activity: 0.01, tau_days: 3, silence_days: 20, last_day: null };
  expect([nextEventState("fading", faded, STATES), nextEventState("fading", faded, STATES, true)])
    .toEqual(["dormant", "fading"]);
});

test("a copy changes no activity, and a burst within a day is one report day", () => {
  const measure = (events: Record<string, number[]>) => measureEventActivity(treeOf(events), at(10), TAU).get("a")!;
  const held = measure({ a: [0, 4] });
  expect(measure({ a: [0, 4, -7] })).toMatchObject({ activity: held.activity, tau_days: held.tau_days });
  // Ten reports on one day have no gap of their own, so the event takes the corpus median.
  expect(measure({ a: Array(10).fill(0), b: [0, 6] }).tau_days).toBe(3 * 6);
  // One gap leans on the corpus median as much as three would.
  expect(measure({ a: [0, 4], b: [0, 1], c: [0, 1] }).tau_days).toBeCloseTo(3 * (4 + 3 * 1) / 4, 12);
});

test("a cold event's recent centroid counts as its members' mean cosine, not the cosine to their centre", () => {
  // Five reports 0.85 alike, and a new one 0.83 from each: 0.885 from their centre.
  const axes = 7;
  const axis = (index: number, value: number) => Array.from({ length: axes }, (_, at) => at === index ? value : 0);
  const add = (a: number[], b: number[]) => a.map((value, index) => value + b[index]!);
  const members = Array.from({ length: 5 }, (_, index) => add(axis(0, Math.sqrt(0.85)), axis(index + 1, Math.sqrt(0.15))));
  const along = 0.83 / Math.sqrt(0.85);
  const centroid = add(axis(0, along), axis(6, Math.sqrt(1 - along ** 2)));
  const join = (mean: boolean) => joinStoryCluster({ centroid, names: [] }, [{
    event_id: "cold", founder: members[0]!, sum: meanDirection(members),
    recent: [{ vector: meanDirection(members), names: [], ...(mean ? { mean: true as const } : {}) }],
  }], { founder_floor: 0.75, link_similarity: 0.88, anchored_similarity: 0.85, anchored_shared: 2 }).joined;
  expect([join(false) === null, join(true) === null]).toEqual([false, true]);
});
