import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { EventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import { assignThreshold, assignTopic } from "../src/assign-story-topics";
import { carryEventDigests } from "../src/carry-event-digests";
import { carryStoryTopics } from "../src/carry-story-topics";
import type { PreviousTopicMap, Recipe, Story, StoryEvent, Topic } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { groupStoryReports } from "../src/group-story-reports";
import { linkStoryEvents, type LinkableGroup } from "../src/link-story-events";
import { matchTopics } from "../src/match-topic-keys";
import { planTopicRun } from "../src/plan-topic-run";

const root = join(import.meta.dir, "../../..");
const HOUR = 3_600_000;

const story = (id: string, links: Partial<Pick<Story, "same_story_as" | "ran_earlier">> = {}): Story => ({
  story_id: id, date: "2026-12-20", published_at: null, source_id: "wire", source_name: "Wire",
  title: id, summary: id, url: "https://example.test/story", same_story_as: null, ran_earlier: [], ...links,
});

const anchors = (...named: string[]): EventAnchors => ({
  namedAnchors: new Set(named), broadAnchors: new Set(), titlePolities: new Set(), titleHasForum: false,
  quantitiesByUnit: new Map(), explicitDates: new Set(),
});

const group = (id: string, vector: number[], hour: number, named: string[] = [], text = id): LinkableGroup => ({
  group_id: id, text, vector, anchors: anchors(...named), first_at: hour * HOUR, last_at: hour * HOUR,
});

test("published links join same-day and earlier-day reports, and links outside the window are ignored", () => {
  const groups = groupStoryReports([
    story("a"), story("b", { same_story_as: "a" }), story("c", { ran_earlier: ["b", "gone"] }), story("d"),
  ]);
  expect(groups.map(members => members.map(member => member.story_id).sort())).toEqual([["a", "b", "c"], ["d"]]);
});

describe("events across days", async () => {
  const policy = (await loadTrackTopicsSettings(root)).events;

  test("close reports join within the window and start a new event after it", () => {
    const events = linkStoryEvents([
      group("quake", [1, 0], 0), group("rescue", [0.99, 0.1], 48), group("later", [1, 0.05], 200),
    ], policy);
    expect(events.map(event => event.group_ids)).toEqual([["quake", "rescue"], ["later"]]);
  });

  test("a looser match needs shared specific names", () => {
    const loose = [0.86, Math.sqrt(1 - 0.86 ** 2)];
    expect(linkStoryEvents([group("a", [1, 0], 0, ["x", "y"]), group("b", loose, 1, ["x", "y"])], policy))
      .toHaveLength(1);
    expect(linkStoryEvents([group("a", [1, 0], 0, ["x", "y"]), group("b", loose, 1, ["z", "w"])], policy))
      .toHaveLength(2);
    // One entity written as several tokens is one shared name, not several.
    const oneEntity: [string[], string, string][] = [
      [["donald", "trump"], "Donald Trump signs a drug order", "Donald Trump threatens steel tariffs"],
      [["new_york", "york"], "New York passes a budget", "New York subway floods"],
      [["bharatiya", "janata", "bjp"], "The Bharatiya Janata Party (BJP) wins", "The Bharatiya Janata Party (BJP) protests"],
      [["pedro", "s\u00e1nchez"], "Pedro S\u00e1nchez visits Rabat", "Pedro S\u00e1nchez faces a vote"],
      [["kim", "jong-un"], "Kim Jong-un opens a missile plant", "Kim Jong-un opens a beach resort"],
      [["robert", "kennedy"], "Robert F. Kennedy Jr. reviews vaccines", "Robert F. Kennedy Jr. bans a food dye"],
      [["mohammed", "salman"], "Mohammed bin Salman visits Paris", "Mohammed bin Salman unveils a city"],
    ];
    for (const [named, first, second] of oneEntity) {
      expect(linkStoryEvents([group("a", [1, 0], 0, named, first), group("b", loose, 1, named, second)], policy))
        .toHaveLength(2);
    }
  });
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

test("an update keeps each story's topic, places new ones and drops a topic with no stories left", () => {
  const topic = (topic_id: number, centroid: number[]): Topic => ({
    topic_id, topic_key: `t-${topic_id}`, first_seen: "2026-12-20", label: `name ${topic_id}`, summary: "s",
    label_reason: null, label_check: "passed", label_faithfulness: 0.9, keywords: [],
    topic_sentences: [{ story_id: "gone", sentence: "Gone." }],
    story_count: 1, source_count: 1, central_story_ids: [], centroid, assign_threshold: 0.5,
  });
  const previous = {
    topics: [topic(0, [1, 0]), topic(1, [0, 1])],
    story_groups: [
      { group_id: "a", story_ids: ["a"], central_story_id: "a", topic_id: 0, probability: 0.7 },
      { group_id: "gone", story_ids: ["gone"], central_story_id: "gone", topic_id: 1, probability: 1 },
    ],
  } as unknown as PreviousTopicMap;
  const members = [[story("a")], [story("b")], [story("c")]];
  const grouped = {
    members, representatives: members.map(group => group[0]!), vectors: [[0, 1], [1, 0.1], [-1, -1]],
    byId: new Map(members.flat().map(row => [row.story_id, row])),
  };
  const { placed, fresh, unassigned } = carryStoryTopics(grouped, previous);
  // A known story keeps its saved topic even though its vector now points elsewhere.
  expect(placed.groups.map(group => group.topic_id)).toEqual([0, 0, -1]);
  expect([fresh, unassigned]).toEqual([2, 1]);
  // A carried name is checked again only after the describe step reads today's members.
  expect(placed.topics.map(row => [row.topic_key, row.label, row.label_check, row.story_count, row.topic_sentences.length]))
    .toEqual([["t-0", "name 0", "not_checked", 2, 0]]);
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
