import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { EventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import { assignThreshold, assignTopic } from "../src/assign-story-topics";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { groupStoryReports } from "../src/group-story-reports";
import { linkStoryEvents, type LinkableGroup } from "../src/link-story-events";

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
