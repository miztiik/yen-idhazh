import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { idOfNewTopic } from "../src/allocate-tree-ids";
import { assignTopicHeirs } from "../src/assign-topic-heirs";
import { areSeriesEditions, readHeadline, type SeriesRule } from "../src/compare-series-headlines";
import { countSharedNames } from "../src/count-shared-names";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { joinStoryCluster, type CandidateEvent, type JoinPolicy } from "../src/join-story-cluster";
import { listStoryNames } from "../src/list-story-names";
import { replayEventLinking } from "../src/replay-event-linking";
import { resolveClusterMembership } from "../src/resolve-cluster-membership";
import { storyFacts } from "./state-story-facts";

const repository = resolve(import.meta.dir, "../../..");

const policy: JoinPolicy = {
  founder_floor: 0.75, link_similarity: 0.88, anchored_similarity: 0.85, anchored_shared: 2,
};
const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)];
const event = (recent: number[], names: string[][][] = []): CandidateEvent => ({
  event_id: "e1", founder: degrees(0), sum: degrees(recent[0]!),
  recent: recent.map((angle, index) => ({ vector: degrees(angle), names: names[index] ?? [] })),
});
const joins = (angle: number, candidate: CandidateEvent, names: string[][] = []) =>
  joinStoryCluster({ centroid: degrees(angle), names }, [candidate], policy).joined !== null;

test("a story cluster must pass most recent members and also reach the founder", () => {
  // 42 degrees passes both newest members but falls under the founder floor: a chain cannot drift away.
  expect(joins(42, event([14, 28]))).toBe(false);
  expect(joins(28, event([0, 14]))).toBe(true);
  // One of two recent members is not most of them; two of three are.
  expect(joins(35, event([0, 14]))).toBe(false);
  expect(joins(35, event([0, 14, 28]))).toBe(true);
});

test("the anchored floor joins only with enough shared names", () => {
  const shared = [["trump", "donald"], ["nato"]];
  expect(joins(30.5, event([0], [shared]), shared)).toBe(true);
  expect(joins(30.5, event([0], [shared]), [["trump"]])).toBe(false);
  expect(joins(33, event([0], [shared]), shared)).toBe(false);
});

describe("names", () => {
  const story = (title: string) => ({ title, summary: "", source_id: "wire", source_name: "Wire" });
  const shared = (first: string, second: string) =>
    countSharedNames(listStoryNames(story(first)), listStoryNames(story(second)));

  test("one written name is one name, whatever its tokens", () => {
    for (const [first, second] of [
      ["Donald Trump signs a drug order", "Donald Trump threatens steel tariffs"],
      ["New York passes a budget", "New York subway floods"],
      ["The Bharatiya Janata Party (BJP) wins", "The Bharatiya Janata Party (BJP) protests"],
      ["Robert F. Kennedy Jr. reviews vaccines", "Robert F. Kennedy Jr. bans a food dye"],
    ]) {
      expect(shared(first!, second!)).toBe(1);
    }
  });

  test("a large country never counts as a shared name", () => {
    expect(shared("China and Russia sign a gas pact", "China and Russia hold naval drills")).toBe(0);
  });

  test("facts add the names that take part in the main action, never background, broad or publisher ones", () => {
    const facts = {
      ...storyFacts("wire-01"),
      who: ["Governor Pramila Rao of India"], whom: ["the Wire newsroom"], where: ["Nagpur"],
      entities: [["Pramila Rao", "PERSON"], ["India", "GPE"], ["Wire", "ORG"], ["Nagpur", "GPE"],
        ["Kiran Mehta", "PERSON"], ["12", "CARDINAL"]].map(([text, label]) => ({ text: text!, label: label! })),
    };
    const rule = {
      name_labels: ["PERSON", "ORG", "GPE"], name_words: 8, name_fields: ["who", "whom"] as ("who" | "whom")[],
    };
    expect(listStoryNames(story("Budget passes"), facts, rule)).toEqual([["pramila rao"]]);
    expect(listStoryNames(story("Budget passes"), facts, { ...rule, name_fields: ["who", "whom", "where"] }))
      .toEqual([["pramila rao"], ["nagpur"]]);
    expect(listStoryNames(story("Budget passes"), facts, null)).toEqual([]);
  });
});

describe("editions of a recurring series", () => {
  const series: SeriesRule = { lead_words: 3, headline_overlap: 0.4, casualty_words: ["death", "toll"] };
  const headline = (title: string, date: string, source_name = "Wire") => readHeadline({ title, date, source_name });
  const editions = (first: string, second: string, later = "2026-12-27", publisher = "Wire") =>
    areSeriesEditions(headline(first, "2026-12-26"), headline(second, later, publisher), series);

  test("new figures or dates in the same words, the same opening or the same count slots make a new edition", () => {
    for (const [first, second] of [
      ["Morning Briefing: Nov. 13", "Morning Briefing: Nov. 14, 2026"],
      ["Gold prices steady across Indian cities on December 26", "Gold prices steady across Indian metro cities on December 27"],
      ["Mettur Dam water level recorded at 92.01 feet on Wednesday", "Mettur Dam water level stands at 92.14 feet"],
      ["Wire shares 15 ChatGPT prompts for 1990s photo edits", "Wire lists ten ChatGPT prompts for 1980s photo edits"],
    ]) {
      expect([first, editions(first!, second!)]).toEqual([first, true]);
    }
  });

  test("a developing story, a revised sum, a repost, one day or another publisher is no new edition", () => {
    for (const [first, second] of [
      ["Death toll rises to 12 after ferry sinks", "Death toll rises to 13 after ferry sinks"],
      ["Nvidia agrees to buy Hugging Face for US$13 billion", "Nvidia agrees to acquire Hugging Face for US$12.93 billion"],
      ["Gold price today", "Gold price today"],
    ]) {
      expect([first, editions(first!, second!)]).toEqual([first, false]);
    }
    const level = ["Mettur Dam water level at 92.01 feet", "Mettur Dam water level at 92.14 feet"] as const;
    expect(editions(...level)).toBe(true);
    expect(editions(...level, "2026-12-26")).toBe(false);
    expect(editions(...level, "2026-12-27", "Daily")).toBe(false);
  });

  test("the linker keeps editions apart however alike they read, and joins them without a series rule", async () => {
    const settings = await loadTrackTopicsSettings(repository);
    const report = (id: string, date: string, feet: string) => ({ id, stories: [{
      story_id: id, date, published_at: null, source_id: "wire", source_name: "Wire", summary: "The dam level.",
      title: `Mettur Dam water level at ${feet} feet`, url: `https://example.test/${id}`, same_story_as: null,
      ran_earlier: [],
    }] });
    const events = async (rule: SeriesRule | null) => (await replayEventLinking({
      clusters: [report("a", "2026-12-26", "92.01"), report("b", "2026-12-27", "92.14")],
      vectorsOf: () => ({ meaning: [1, 0], topic: [1, 0] }),
      settings: { ...settings, events: { ...settings.events, series: rule } },
    })).events.map(event => event.story_ids);
    expect(await events(series)).toEqual([["a"], ["b"]]);
    expect(await events(null)).toEqual([["a", "b"]]);
  });
});

test("the newest observation holding a key places it, and merged clusters resolve to their survivor", () => {
  const cluster = (cluster_id: string, keys: string[], first_accepted_at = "2026-12-20T00:00:00Z") => ({
    cluster_id, keys: keys.map(canonical_key => ({ canonical_key, first_accepted_at })),
    last_report_at: first_accepted_at, expires_at: "2026-12-30T00:00:00Z",
  });
  const merged = (cluster_id: string, survivor_id: string) => ({
    cluster_id, survivor_id, state: "merged" as const, changed_at: "2026-12-21T00:00:00Z",
    last_report_at: "2026-12-20T00:00:00Z", expires_at: "2026-12-30T00:00:00Z",
  });
  const membership = resolveClusterMembership([
    { day: "2026-12-22", clusters: [cluster("new", ["k1"])], lifecycle: [merged("b", "c")] },
    { day: "2026-12-21", clusters: [cluster("old", ["k1", "k2"])], lifecycle: [merged("a", "b")] },
    { day: "2026-12-20", clusters: [cluster("a", ["k3"], "2026-12-19T00:00:00Z")], lifecycle: [] },
  ]);
  expect(Object.fromEntries(membership.clusterOf)).toEqual({ k1: "new", k2: "old", k3: "c" });
  expect(Object.fromEntries(membership.mergedInto)).toEqual({ a: "c", b: "c" });
  expect(membership.acceptedAt.get("k3")).toBe("2026-12-19T00:00:00.000Z");
});

test("a refitted topic keeps its ID by shared events; a split part and a new topic get new ones", () => {
  const seen = new Map(["a", "b", "c", "d", "e", "f"].map((id, index) => [id, index]));
  const heirs = assignTopicHeirs({
    saved: [{ id: "wide", event_ids: ["a", "b", "c"] }, { id: "small", event_ids: ["d"] },
      { id: "gone", event_ids: ["x"] }],
    groups: [["b", "c", "d"], ["a"], ["e", "f"]], firstSeenOf: id => seen.get(id)!, baseSnapshotId: "base",
  });
  expect(heirs.ids).toEqual(["wide", idOfNewTopic("a", "base"), idOfNewTopic("e", "base")]);
  expect(heirs.merged).toEqual(new Map([["small", "wide"]]));
  expect(heirs.faded).toEqual(["gone"]);
});
