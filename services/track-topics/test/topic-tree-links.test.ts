/** Does a topic job run publish story cluster links, and join by the scorer in force, through the real stores? */
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { StoryFacts } from "@idhazh/common-contracts";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { nameJoinScorer, type JoinScorer } from "../src/declare-join-scorer";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import {
  eventOf, openTreeHarness, readPublished, repository, runTreeJob, story, TREE, type TreeHarness,
} from "./run-tree-job";

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180), 0, 0];
// 40 degrees keeps the founder floor but fails the fixed rule, and is close enough to link.
const VECTORS: [string, number[]][] = [
  ["Acme plant burns", degrees(0)], ["Acme shares slide after fire", degrees(40)], ["Cup final tonight", [0, 0, 1, 0]],
];
const encode = async (texts: readonly string[]) =>
  texts.map(text => VECTORS.find(([title]) => text.includes(title))?.[1] ?? null);

const STORIES = [
  story("news-01", "Acme plant burns", 1), story("news-02", "Acme shares slide after fire", 3),
  story("news-03", "Cup final tonight", 4),
];
const cluster = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const PLACED: Record<string, string> = { "news-01": cluster(1), "news-02": cluster(2), "news-03": cluster(3) };

const facts = (story_key: string, day: string, place: string): StoryFacts => ({
  version: "2026-12-27", story_key, entities: [{ text: "Acme", label: "ORG" }], who: ["Acme"], did: "say",
  whom: [], where: [place], when_from: day, when_to: day, when_precision: "day", negated: false, planned: false,
  evidence_sentence: "Acme said so.", text_fingerprint: null, fingerprint_complete: false,
});
const FACTS = [facts("news-01", "2026-12-18", "Porto"), facts("news-02", "2026-12-19", "Porto")];

let settings: TrackTopicsSettings;
let harness: TreeHarness;

beforeAll(async () => {
  settings = { ...await loadTrackTopicsSettings(repository), tree: TREE };
});
beforeEach(async () => {
  harness = await openTreeHarness();
});
afterEach(async () => {
  await harness.close();
});

const run = (scorer?: JoinScorer, tree = TREE) => runTreeJob(harness, {
  stories: STORIES, placed: PLACED, recipe: RECIPE, encode, settings: { ...settings, tree }, facts: FACTS,
  ...scorer === undefined ? {} : { scorer },
});

const readRelations = () => harness.withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: false });
  await clients.graph.open(load.directory);
  return clients.graph.readRelations();
});

test("a later report of an earlier event follows it by their action days, and stays linked once", async () => {
  await run();
  const relations = await readRelations();
  expect(relations.map(edge => [edge.kind, edge.source_id, edge.target_id, edge.weight_kind]))
    .toEqual([["follows", cluster(2), cluster(1), "relation"]]);
  expect(relations[0]!.evidence).toMatchObject({ basis: "event_time", shared_names: ["acme"] });
  // The same days again link nothing new and keep the edge as it was.
  const second = await run();
  expect(second.growth.decisions).toEqual([]);
  expect(await readRelations()).toEqual(relations);
});

// Joins when the cosine to the event centre reaches 0.75.
const SCORER: JoinScorer = { features: ["similarity"], means: [0], scales: [1], weights: [40], intercept: -30, cut: 0.5 };

test("the scorer in force joins the pair the fixed rule refuses, weighing the join by its probability", async () => {
  const without = await run();
  expect(without.growth.decisions.map(decision => decision.joined)).toEqual([false, false, false]);
  await harness.close();
  harness = await openTreeHarness();

  const joined = await run(SCORER);
  const { tree } = await readPublished(harness, RECIPE);
  expect(eventOf(tree, "news-02")).toBe(eventOf(tree, "news-01"));
  expect(tree.clusters.get(cluster(2))!.weight).toMatchObject({ version: nameJoinScorer(SCORER), kind: "join_probability" });
  expect(tree.clusters.get(cluster(2))!.weight!.value).toBeGreaterThan(0.5);
  const shown = joined.growth.decisions.find(decision => decision.cluster_id === cluster(2))!.shown!;
  expect(Object.fromEntries(shown.features.map(({ name, value }) => [name, value])))
    .toMatchObject({ rule_passes: 0, time_overlap: -1, place_match: 1 });
});

test("the founder floor holds the scorer back, so a chain cannot drift from its start", async () => {
  // The same pair still scores above the cut, but its cosine of 0.766 to the founder is now below the floor.
  const held = await run(SCORER, { ...TREE, founder_floor: 0.8 });
  expect(held.growth.decisions.map(decision => decision.joined)).toEqual([false, false, false]);
  const shown = held.growth.decisions.find(decision => decision.cluster_id === cluster(2))!.shown!;
  expect(shown.features.find(({ name }) => name === "join_probability")!.value).toBeGreaterThan(0.5);
});
