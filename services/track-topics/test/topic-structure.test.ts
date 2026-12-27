import { expect, test } from "bun:test";
import { assignThreshold, assignTopic } from "../src/assign-story-topics";
import { carryEventDigests } from "../src/carry-event-digests";
import type { PreviousTopicMap, Recipe, Story, StoryEvent } from "../src/declare-topic-contracts";
import { groupStoryReports } from "../src/group-story-reports";
import { matchTopics } from "../src/match-topic-keys";
import { planTopicRun } from "../src/plan-topic-run";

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

test("a saved digest is kept until its event gains a report or loses one it read", () => {
  const event = (story_ids: string[], digest: StoryEvent["digest"] = null): StoryEvent => ({
    event_id: `event-${story_ids[0]}`, topic_id: -1, group_ids: story_ids, central_group_id: story_ids[0]!, story_ids,
    source_count: 1, first_published_at: null, last_published_at: null, digest,
  });
  const digest = { report_story_ids: ["a", "b"] } as NonNullable<StoryEvent["digest"]>;
  const saved = [event(["a", "b", "c"], digest)];
  const kept = (ids: string[]) => carryEventDigests([event(ids)], saved)[0]!.digest !== null;
  expect([kept(["a", "b", "c"]), kept(["a", "b"]), kept(["a", "b", "d"]), kept(["a", "c"])])
    .toEqual([true, true, false, false]);
});
