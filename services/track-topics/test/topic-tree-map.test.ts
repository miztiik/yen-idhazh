/** Does the map stage fit topics over the tree's events, keep their IDs and carry the words the model gave them? */
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { buildTopicMap } from "../src/build-topic-map";
import {
  PreviousTopicMapSchema, type PreviousTopicMap, type Recipe, type Story, type TopicMap,
} from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import { emptyTree, type TopicTree, type TreeEvent, type TreeTopic } from "../src/declare-topic-tree";
import { fitTreeTopics } from "../src/fit-tree-topics";
import { createChangeLog } from "../src/record-graph-changes";
import type { WindowEvent } from "../src/view-window-tree";
import {
  eventOf, NOW, openTreeHarness, readPublished, repository, runTreeJob, story, TREE, WINDOW, type TreeHarness,
} from "./run-tree-job";

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 768, precision: "float32",
};
const MAP_RECIPE: Recipe = {
  encoder_model: "example/encoder", encoder_revision: "1", preset_sha256: "a".repeat(64), topic_prefix: "topic: ",
  event_prefix: "event: ", settings_version: "2026-12-27",
};
const THEMES = ["flood river dam rescue", "chip factory export tariff", "election ballot vote turnout"];

// Stands in for the text encoder, the one boundary the run calls out to: a story sits near its theme's centre.
const hashVector = (text: string) =>
  Array.from(createHash("shake256", { outputLength: 768 }).update(text).digest(), byte => byte / 255 - 0.5);
const encode = async (texts: readonly string[]) => texts.map(text => {
  const body = text.replace(/^(?:event|topic): /, "");
  const centre = hashVector(THEMES.find(theme => body.includes(theme.split(" ")[0]!)) ?? body);
  // A late report sits closer to its theme, so a saved topic's cut-off admits it.
  const share = body.includes("late") ? 0.4 : 0.8;
  return hashVector(body).map((noise, index) => centre[index]! + noise * share);
});
const embed = async (texts: string[]) => await encode(texts.map(text => RECIPE.topic_prefix + text)) as number[][];

const themed = (id: string, theme: number, date = "2026-12-20"): Story => ({
  ...story(id, `${THEMES[theme]} ${id}`, 1), date, published_at: `${date}T01:00:00Z`,
});
const floods = Array.from({ length: 8 }, (_, index) => themed(`flood-${index}`, 0));
const chips = Array.from({ length: 8 }, (_, index) => themed(`chip-${index}`, 1));
const FIRST = [...floods, ...chips];
const LATER = [...FIRST, themed("flood-late", 0, "2026-12-21"), themed("vote-0", 2, "2026-12-21")];

/** A map saved before topics had lasting IDs: one topic and one digest over the flood stories. */
const oldMap = () => PreviousTopicMapSchema.parse({
  version: "2026-12-25", recipe: MAP_RECIPE, generation: null, fitted_on: "2026-12-19", refit_due: false,
  topics: [{
    topic_id: 0, topic_key: "t-0123456789ab", first_seen: "2026-12-01", label: "River floods", summary: "Dams fail.",
    label_reason: null, label_faithfulness: null, keywords: [], topic_sentences: [], story_count: 8, source_count: 8,
    central_story_ids: [], centroid: hashVector(THEMES[0]!), assign_threshold: 0.5,
  }],
  story_groups: floods.map(row => ({
    group_id: row.story_id, story_ids: [row.story_id], central_story_id: row.story_id, topic_id: 0, probability: 1,
  })),
  events: [{
    event_id: "event-flood-0", topic_id: 0, group_ids: ["flood-0"], central_group_id: "flood-0", story_ids: ["flood-0"],
    source_count: 1, first_published_at: null, last_published_at: null,
    digest: {
      headline: "A dam bursts upstream", summary: "s", who: [], where: "", when: "", why_how: "", updates: [],
      conflicts: [], report_story_ids: ["flood-0"], faithfulness: null, fallback: false, reasons: [],
      rejected_summary: null,
    },
  }],
  metrics: {
    stories: 8, story_groups: 8, topics: 1, events: 1, multi_report_events: 0, outlier_share: 0,
    largest_topic_share: 1, keyword_diversity: 0, silhouette: null, dbcv: null, coherence_cv: null,
    near_copy_pairs: 0, related_pairs: 0, skipped_stories: 0, new_story_groups: 8, new_unassigned_share: null,
  },
  sweep: [],
});

const savedFrom = (map: TopicMap): PreviousTopicMap => PreviousTopicMapSchema.parse(
  Object.fromEntries(Object.keys(PreviousTopicMapSchema.shape).map(key => [key, map[key as keyof TopicMap]])));

const words = (map: TopicMap) => map.topics.map(topic => [topic.topic_key, topic.label, topic.story_count]).sort();

let settings: TrackTopicsSettings;
let harness: TreeHarness;

beforeAll(async () => {
  const loaded = await loadTrackTopicsSettings(repository);
  settings = {
    ...loaded, tree: TREE,
    topics: {
      ...loaded.topics, sweep: [], umap: { ...loaded.topics.umap, n_neighbors: 5 },
      // Five or more per topic, so the eight stories of one theme can never split into two.
      hdbscan: { ...loaded.topics.hdbscan, min_cluster_size: 5, min_samples: 2 },
    },
  };
});
beforeEach(async () => {
  harness = await openTreeHarness();
});
afterEach(async () => {
  await harness.close();
});

const run = (stories: Story[], previous: PreviousTopicMap, mode: "auto" | "fit" = "auto") =>
  runTreeJob<TopicMap>(harness, {
    stories, placed: {}, recipe: RECIPE, encode, settings,
    view: (clients, loaded) => buildTopicMap({
      window: WINDOW, stories, mode, previous, recipeChanged: loaded.recipe_changed,
      baseSnapshotId: loaded.base_snapshot_id, recipe: MAP_RECIPE, settings, targets: {}, clients, embed,
      signal: new AbortController().signal, now: NOW.toISOString(),
    }),
  });

test("a first fit takes the saved map's words by shared stories, and later runs keep each topic's ID", async () => {
  const first = (await run(FIRST, oldMap())).view!;
  expect(first.fit_reason).toBe("first_run");
  expect(first.topics.map(topic => topic.story_count)).toEqual([8, 8]);
  const flood = first.topics.find(topic => topic.label === "River floods")!;
  expect(flood.first_seen).toBe("2026-12-01");
  const { tree } = await readPublished(harness, RECIPE);
  expect(first.topics.map(topic => topic.topic_key).sort()).toEqual([...tree.topics.keys()].sort());
  expect(first.events.map(event => event.event_id).sort()).toEqual([...tree.events.keys()].sort());
  const floodEvent = tree.events.get(eventOf(tree, "flood-0"))!;
  expect([floodEvent.name, floodEvent.digest_named]).toEqual(["A dam bursts upstream", true]);
  expect(first.events.find(event => event.event_id === floodEvent.id)!.digest?.headline).toBe("A dam bursts upstream");

  // The model renames both topics after that run, and two reports arrive.
  const named = savedFrom(first);
  for (const topic of named.topics) {
    Object.assign(topic, { label: topic.topic_key === flood.topic_key ? "Flooding" : "Chip trade", label_reason: null });
  }
  const second = (await run(LATER, named)).view!;
  expect(second.fit_reason).toBeNull();
  const chip = first.topics.find(topic => topic.topic_key !== flood.topic_key)!;
  expect(words(second)).toEqual([[flood.topic_key, "Flooding", 9], [chip.topic_key, "Chip trade", 8]].sort());
  expect(second.story_groups.find(group => group.story_ids.includes("vote-0"))!.topic_id).toBe(-1);

  const third = (await run(LATER, savedFrom(second), "fit")).view!;
  expect(third.fit_reason).toBe("requested");
  // A full fit may take the stray vote into either topic, so only the topics' IDs and names are compared.
  expect(words(third).map(([key, label]) => [key, label])).toEqual(words(second).map(([key, label]) => [key, label]));
}, 120_000);

const node = (id: string, named_after: string[]): TreeTopic => ({
  id, created_at: NOW.toISOString(), name: id, summary: null, label_reason: null, named_after,
  first_seen: "2026-12-19", centroid: hashVector(id), assign_threshold: 0.5, keywords: [], runs_seen: 1,
  fitted_on: "2026-12-19",
});
const event = (id: string, topic_id: string | null, created_at = NOW.toISOString()): TreeEvent => ({
  id, topic_id, topic_weight: null, name: id, created_at, last_report_at: created_at, state: null,
  founder_story_id: id, founder_cluster_id: id, recent: [], names: [], named_after: [id], digest_named: false,
  weighed: false, cluster_ids: new Set(),
});

/** A fit of the given stories, each its own event in the saved topic named beside it. */
async function refit(
  tree: TopicTree, placed: readonly (readonly [Story, string | null])[], continueTopics = true,
  weighed: (row: number) => boolean = () => false,
) {
  const events: WindowEvent[] = await Promise.all(placed.map(async ([row, topic], at) => {
    const held = { ...event(row.story_id, topic), weighed: weighed(at) };
    tree.events.set(held.id, held);
    return { event: held, clusters: [], stories: [row], topic: (await encode([row.title]))[0]! };
  }));
  const changes = createChangeLog({ baseSnapshotId: null, decidedAt: NOW.toISOString(), ruleVersion: "topics-test" });
  const fit = await fitTreeTopics({
    tree, events, continueTopics, previous: null, settings, embed, signal: new AbortController().signal,
    changes, ruleVersion: "topics-test", baseSnapshotId: null, day: WINDOW.to, now: NOW.toISOString(),
  });
  return { fit, recorded: changes.changes().map(change => `${change.op} ${change.level} ${change.subject_id}`) };
}

test("a pass between full fits adds a topic only where most events are new", async () => {
  const unclaimed = [...floods, ...chips].map(row => [row, null] as const);
  const tree = emptyTree();
  // Events a full fit left out, clustered alone again, would make the topics that fit refused.
  await refit(tree, unclaimed, false, () => true);
  expect(tree.topics.size).toBe(0);
  // Five of the eight floods are new, and one of the eight chip reports.
  await refit(tree, unclaimed, false, row => row < 3 || row > floods.length);
  expect([...tree.topics.keys()]).toHaveLength(1);
  expect(tree.events.get("flood-0")!.topic_id).toBe([...tree.topics.keys()][0]!);
  expect(tree.events.get("chip-0")!.topic_id).toBeNull();
  expect([...tree.events.values()].every(held => held.weighed)).toBe(true);
}, 120_000);

test("a refit that joins two saved topics keeps one ID and moves all of the other's events", async () => {
  const tree = emptyTree();
  // A was named for three events that have since gone dormant, which the tree no longer holds.
  tree.topics.set("A", node("A", ["flood-0", "flood-1", "old-0", "old-1", "old-2", "gone-0", "gone-1", "gone-2"]));
  tree.topics.set("B", node("B", ["flood-5", "flood-6", "flood-7", "older"]));
  // Events outside the window: most of those A was named for, and one of B's.
  for (const id of ["old-0", "old-1", "old-2"]) tree.events.set(id, event(id, "A", "2026-12-01T00:00:00.000Z"));
  tree.events.set("older", event("older", "B", "2026-12-01T00:00:00.000Z"));
  const { fit, recorded } = await refit(tree, [
    ...floods.map((row, index) => [row, index < 5 ? "A" : "B"] as const),
    ...chips.map(row => [row, null] as const),
  ]);
  expect(fit.aliases).toEqual([{ old_id: "B", new_id: "A", created_at: NOW.toISOString() }]);
  expect(["older", "flood-7"].map(id => tree.events.get(id)!.topic_id)).toEqual(["A", "A"]);
  expect(tree.topics.has("B")).toBe(false);
  expect(recorded).toEqual(expect.arrayContaining(["merge topic A", "reassign event flood-7"]));
  // Named events that left the window still count, so the name stays.
  expect(tree.topics.get("A")!.name).toBe("A");
}, 120_000);

test("a window too small to form a topic leaves its events unplaced and the saved topic to fade", async () => {
  const tree = emptyTree();
  tree.topics.set("A", node("A", ["flood-0", "flood-1"]));
  const { fit, recorded } = await refit(tree, floods.slice(0, 3).map(row => [row, "A"] as const));
  expect([...tree.events.values()].map(held => held.topic_id)).toEqual([null, null, null]);
  expect([fit.aliases, tree.topics.has("A"), recorded.toSorted()]).toEqual(
    [[], true, ["retract event flood-0", "retract event flood-1", "retract event flood-2"]]);
}, 120_000);
