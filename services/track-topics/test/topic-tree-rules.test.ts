import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { idOfNewTopic } from "../src/allocate-tree-ids";
import { assignTopicHeirs } from "../src/assign-topic-heirs";
import { areSeriesEditions, readHeadline, type SeriesRule } from "../src/compare-series-headlines";
import { countSharedNames } from "../src/count-shared-names";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { addCluster, emptyTree, type TreeEvent, type TreeTopic } from "../src/declare-topic-tree";
import { joinStoryCluster, type CandidateEvent, type JoinPolicy } from "../src/join-story-cluster";
import { createEditionCheck } from "../src/keep-editions-apart";
import { listStoryNames } from "../src/list-story-names";
import { markSecondTopics } from "../src/mark-second-topics";
import { replayEventLinking } from "../src/replay-event-linking";
import { resolveClusterMembership } from "../src/resolve-cluster-membership";
import { weighNameRarity } from "../src/weigh-shared-entities";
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

/** Topics at angles on a circle, and events placed in the topic named for them, with their headlines. */
function secondTopicWorld() {
  const tree = emptyTree();
  const at = "2026-12-20T00:00:00.000Z";
  const topic = (id: string, name: string, angle: number, extra: Partial<TreeTopic> = {}) => tree.topics.set(id, {
    id, name, created_at: at, centroid: degrees(angle), assign_threshold: 0.9, first_seen: "2026-12-20",
    keywords: [], summary: null, label_reason: null, named_after: [], runs_seen: 1, fitted_on: "2026-12-20", ...extra,
  });
  /** The first headline names the event, and each other one a story cluster of it. */
  const event = (id: string, topic_id: string | null, [name, ...others]: string[]) => {
    tree.events.set(id, {
      id, topic_id, topic_weight: topic_id === null ? null : { value: 0.99, version: "v" }, name: name!, created_at: at,
      last_report_at: at, state: "active", founder_story_id: id, founder_cluster_id: id, recent: [], names: [],
      named_after: [], digest_named: false, weighed: true, cluster_ids: new Set(),
    });
    for (const [index, headline] of others.entries()) {
      addCluster(tree, { id: `${id}-${index}`, event_id: id, name: headline, created_at: at, last_report_at: at,
        contributions: 1, weight: null });
    }
  };
  topic("chips", "Chip Exports", 0);
  topic("tariffs", "Trade Tariffs", 16);
  // Each is as close as tariffs or closer, and none may be a second topic.
  topic("unnamed", "chip, tariff", 8,
    { label_reason: "not_labelled", keywords: [{ term: "chip", score: 1 }, { term: "tariff", score: 1 }] });
  topic("echo", "Chip export", 8);
  topic("vacant", "Port Strikes", 8);
  for (const id of ["tariffs", "unnamed", "echo"]) event(`${id}-own`, id, [id]);
  return { tree, event };
}

test("an event's second topic is one whose name a single headline says, at or above its cut-off", async () => {
  const { tree, event } = secondTopicWorld();
  const events: Record<string, [angle: number, ...headlines: string[]]> = {
    said: [8, "Port strikes end as a trade tariff cut lifts chip exports"],
    "said-by-a-cluster": [8, "Chip makers react", "New trade tariffs on chips"],
    "split-across-headlines": [8, "Chip trade slows", "Tariff talks stall"],
    "one-word": [8, "Tariffs hit chip makers"],
    "below-the-cut-off": [45, "Trade tariffs on chips widen"],
    unplaced: [8, "Trade tariffs return"],
    "no-vector": [8, "Trade tariffs on hold"],
  };
  for (const [id, [, ...headlines]] of Object.entries(events)) event(id, id === "unplaced" ? null : "chips", headlines);
  for (const id of ["unplaced", "no-vector"]) tree.events.get(id)!.also_in = "tariffs";
  const known = new Map(Object.entries(events).filter(([id]) => id !== "no-vector")
    .map(([id, [angle]]) => [id, degrees(angle)]));
  const mark = async (second_topic_name_share: number) => {
    await markSecondTopics({
      tree, eventIds: Object.keys(events), known, vectors: { read: async () => [] },
      rule: { second_topic_name_share },
    });
    return Object.keys(events).filter(id => tree.events.get(id)!.also_in === "tariffs");
  };
  expect(await mark(1)).toEqual(["said", "said-by-a-cluster"]);
  expect(await mark(0.5)).toEqual(["said", "said-by-a-cluster", "split-across-headlines", "one-word"]);
  expect([...tree.events.values()].filter(one => one.also_in !== undefined && one.also_in !== "tariffs")).toEqual([]);
});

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

  test("a qualified place is another place, never the bare name inside it", () => {
    for (const [first, second] of [
      ["North Korea fires a missile", "South Korea holds drills"],
      ["Sudan army advances", "South Sudan votes"],
      ["Uttar Pradesh floods", "Madhya Pradesh floods"],
    ]) {
      expect([first, shared(first!, second!)]).toEqual([first, 0]);
    }
    expect(listStoryNames(story("South Korea and North Korea resume talks")))
      .toEqual([["north korea"], ["south korea"]]);
    expect(shared("North Korea fires a missile", "Analysts watch North Korea")).toBe(1);
    expect(shared("BRICS summit opens in New Delhi", "Modi hosts summit in Delhi")).toBe(1);
    const rarity = weighNameRarity([["north korea"], ["south korea"], ["korea"]]);
    expect(rarity(["korea"])).toBeCloseTo(Math.log(1 + 3));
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
  const series: SeriesRule = {
    series_words: ["price", "prices", "rates", "water level", "shares", "chatgpt prompts", "briefing"],
    headline_overlap: 0.4, casualty_words: ["death", "toll", "casualties"],
  };
  const headline = (title: string, date: string, source_name = "Wire") => readHeadline({ title, date, source_name });
  const editions = (first: string, second: string, later = "2026-12-27", publisher = "Wire") =>
    areSeriesEditions(headline(first, "2026-12-26"), headline(second, later, publisher), series);
  const report = (id: string, date: string, title: string) => ({
    story_id: id, date, published_at: null, source_id: "wire", source_name: "Wire", summary: "The dam level.",
    title, url: `https://example.test/${id}`, same_story_as: null, ran_earlier: [],
  });
  const level = [
    "Mettur Dam water level at 92.01 feet", "Mettur Dam water level at 92.14 feet",
  ] as const;

  test("new dates, counts or readings in a series headline make a new edition", () => {
    for (const [first, second] of [
      ["Morning Briefing: Nov. 13", "Morning Briefing: Nov. 14, 2026"],
      ["Gold price today: Rs 72,000 per 10 grams", "Gold price today: Rs 72,500 per 10 grams"],
      ["Petrol and diesel prices stayed flat on November 12", "Petrol and diesel prices remained steady on November 21"],
      // A column whose headlines state no figure.
      ["Gold prices fall in Indian cities", "Gold prices rise across Indian metros"],
      ["Best CD rates today: lock in 4.30% APY", "Best CD rates today: Marcus offers 4.35% APY on a long term"],
      ["Mettur Dam water level recorded at 92.01 feet on Wednesday", "Mettur Dam water level stands at 92.14 feet"],
      ["Wire shares 15 ChatGPT prompts for 1990s photo edits", "Wire lists ten ChatGPT prompts for 1980s photo edits"],
    ]) {
      expect([first, editions(first!, second!)]).toEqual([first, true]);
    }
  });

  test("a developing story, a sum of money, a rewritten number or a repost is no new edition", () => {
    for (const [first, second] of [
      // Alike openings on two dated days that name no series.
      ["Bank of England expected to cut rates on Thursday", "Bank of England cuts rates today"],
      ["Iran war live updates today: Tehran says talks possible", "Iran war live updates today: US rejects Tehran offer"],
      ["Zorvex shares sale worth US$13 billion", "Zorvex shares sale worth US$12.93 billion"],
      ["Zorvex shares sale crosses 500 crores", "Zorvex shares sale crosses 600 crores"],
      ["Zorvex shares up 5.50%", "Zorvex shares up 5.5%"],
      ["Zorvex shares in a 4.25-4.50% band", "Zorvex shares in a 4.25%-4.5% band"],
      ["Zorvex sells 12,000 shares", "Zorvex sells 12000 shares"],
      // Running counts of one developing story.
      ["Measles cases rise to 120", "Measles cases rise to 150"],
      ["Wildfire burns 5,000 acres", "Wildfire burns 12,000 acres"],
      ["Fuel price protest toll rises to 5", "Fuel price protest toll rises to 7"],
      ["Fuel price protest casualties rise to 5", "Fuel price protest casualties rise to 7"],
      ["Gold price today", "Gold price today"],
    ]) {
      expect([first, editions(first!, second!)]).toEqual([first, false]);
    }
    expect(editions(...level)).toBe(true);
    expect(editions(...level, "2026-12-26")).toBe(false);
    expect(editions(...level, "2026-12-27", "Daily")).toBe(false);
  });

  test("two events compare alike whichever founding story has left the tree", async () => {
    const published = [report("a", "2026-12-26", level[0]), report("b", "2026-12-27", level[1])];
    const holds = () => createEditionCheck({
      rule: series, tree: emptyTree(), stories: [],
      readDays: async days => published.filter(story => days.includes(story.date)),
    });
    const founded = (id: string, day: string): TreeEvent => ({
      id, topic_id: null, topic_weight: null, name: null, created_at: day, last_report_at: day, state: null,
      founder_story_id: id, founder_cluster_id: id, founder_day: day, recent: [], names: [], named_after: [],
      digest_named: false, weighed: false, cluster_ids: new Set(),
    });
    const [first, second] = [founded("a", "2026-12-26"), founded("b", "2026-12-27")];
    expect(await holds()(first, second)).toBe(true);
    expect(await holds()(second, first)).toBe(true);
  });

  test("the linker keeps editions apart however alike they read, and joins them without a series rule", async () => {
    const settings = await loadTrackTopicsSettings(repository);
    const events = async (rule: SeriesRule | null) => (await replayEventLinking({
      clusters: [report("a", "2026-12-26", level[0]), report("b", "2026-12-27", level[1])]
        .map(story => ({ id: story.story_id, stories: [story] })),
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
