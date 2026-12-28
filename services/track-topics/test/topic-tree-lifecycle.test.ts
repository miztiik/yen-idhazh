/** Do events fade out of the hot tree, leave a signature behind, and come back under the same ID? */
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { readSnapshotDraft, writeSnapshotDraft } from "@idhazh/persist-state/directory";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { JoinScorer } from "../src/declare-join-scorer";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import {
  eventOf, openTreeHarness, readPublished, repository, runTreeJob, story, TREE, type Clients, type TreeHarness,
  type TreeJobInput,
} from "./run-tree-job";

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const OTHER_RECIPE: EncoderRecipe = { ...RECIPE, event_prefix: "event again: " };
const TOPIC = "11111111-1111-4111-8111-111111111111";
const [C1, C3, C4] = [1, 3, 4].map(n => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`) as
  [string, string, string];

const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180), 0, 0];
// Each headline's recorded vector. "Port Azure", "Arena North" and "Lorimer Bay" are the names they state.
const VECTORS: [string, number[]][] = [
  ["Quake hits Port Azure", degrees(0)], ["Rescuers search rubble in Port Azure", degrees(7)],
  ["Port Azure reopens after quake", degrees(10)], ["Quake shakes Lorimer Bay", degrees(3)],
  ["Cup final at Arena North", [0, 0, 1, 0]], ["Cup rematch planned at Arena North", [0, 0, 1, 0.1]],
  ["Rate decision due", [0, 0, 0, 1]], ["Rates held again", [0, 0, 0.05, 1]], ["Chip plant opens", [0, -1, 0, 0]],
  ["Port Azure dam water level at 10 feet", degrees(0)], ["Port Azure dam water level at 12 feet", degrees(2)],
];
const encode = async (texts: readonly string[]) =>
  texts.map(text => VECTORS.find(([title]) => text.includes(title))?.[1] ?? null);

const on = (date: string, id: string, title: string, hour = 1): Story =>
  ({ ...story(id, title, hour), date, published_at: `${date}T0${hour}:00:00Z` });
const quake = on("2026-12-20", "news-01", "Quake hits Port Azure", 1);
const rescue = on("2026-12-20", "news-02", "Rescuers search rubble in Port Azure", 2);
const cup = on("2026-12-20", "news-03", "Cup final at Arena North", 3);

const noon = (day: string) => new Date(`${day}T12:00:00Z`);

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

/** A job at noon of `today`, reading the four days before it and today. */
function run(today: string, stories: Story[], extra: Partial<TreeJobInput<null>> = {}) {
  const from = new Date(noon(today).getTime() - 4 * 86_400_000).toISOString().slice(0, 10);
  return runTreeJob(harness, {
    stories, placed: {}, recipe: RECIPE, encode, settings, now: noon(today), window: { from, to: today }, ...extra,
  });
}

/** Reads the published snapshot with the cold months named, as a later job would. */
const inspect = <Result>(
  today: string, work: (clients: Clients) => Promise<Result>, cold_months: string[] = [], recipe = RECIPE,
) => harness.withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: false, cold_months });
  await clients.graph.open(load.directory);
  await clients.vectors.open(load.directory, recipe);
  return work(clients);
}, noon(today));

/** Writes into the published graph between runs, as another stage would. */
const amend = (today: string, write: (graph: Clients["graph"]) => Promise<void>) => harness.withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: true });
  const directory = { relative: load.directory, path: join(harness.root, load.directory) };
  await clients.graph.open(load.directory);
  await write(clients.graph);
  const checkpoint = await clients.graph.checkpoint(7, 24);
  const draft = await readSnapshotDraft(directory);
  await writeSnapshotDraft(directory, {
    ...draft, encoder: draft.encoder ?? RECIPE, integrity: "valid",
    files: [...new Set([...draft.files, checkpoint.file!, ...checkpoint.change_files])],
  });
  await clients.state.publish(load.directory, load.head);
}, noon(today));

const seedTopic = (today: string) => amend(today, graph => graph.upsertNodes([{
  id: TOPIC, kind: "topic", name: "Quake recovery", state: null, created_at: noon(today).toISOString(),
  last_report_at: null, retired_at: null, cold_month: null,
  props: {
    centroid: degrees(0), assign_threshold: 0.9, first_seen: today, keywords: [], summary: null, label_reason: null,
    named_after: [], runs_seen: 1, fitted_on: today,
  },
}]));

test("a report four months after dormancy brings its event back under its ID, and links resolve through stubs", async () => {
  await seedTopic("2026-12-24");
  const rate = on("2026-12-20", "news-04", "Rate decision due", 4);
  const firstRun = { placed: { "news-01": C1, "news-02": C1, "news-04": C4 } };
  await run("2026-12-24", [quake, rescue, cup, rate], firstRun);
  // Reading the same day again adds no contribution.
  const replay = await run("2026-12-24", [quake, rescue, cup, rate], firstRun);
  expect(replay.growth.changes.changes()).toEqual([]);
  const { tree: first, eventRows } = await readPublished(harness, RECIPE);
  const [quakeEvent, cupEvent] = [eventOf(first, "news-01"), eventOf(first, "news-03")];
  expect(eventRows.find(row => row.event_id === quakeEvent)!.count).toBe(2);
  expect(first.events.get(quakeEvent)!.topic_id).toBe(TOPIC);
  // A link between story clusters of two events: the rate decision follows the quake.
  await amend("2026-12-24", graph => graph.upsertEdges([{
    kind: "follows", source_id: C4, target_id: C1, weight: 0.9, weight_kind: "relation", weight_version: "test",
    evidence: {
      similarity: 0.8, event_similarity: 0.8, shared_names: ["rates"], gap_hours: 48, basis: "reference", linked_by: C4,
    },
    created_at: noon("2026-12-24").toISOString(), retired_at: null,
  }]));

  // Four months on only the rate decision still reports, in a new story cluster of its event, so the linked cluster is
  // unchanged: the quake leaves a signature, the single cup report nothing.
  const second = await run("2027-04-20", [on("2027-04-19", "news-05", "Rates held again")]);
  expect(second.lifecycle).toEqual({ signed: 1, forgotten: 1, expired: 0, recovered: 0 });
  const gone = await inspect("2027-04-20", async clients => ({
    nodes: (await clients.graph.readNodes([quakeEvent, cupEvent, C1])).nodes,
    links: await clients.linksFrom(C4),
    events: await clients.vectors.read("events", [quakeEvent, cupEvent]),
    signatures: await clients.vectors.read("signatures", [quakeEvent, cupEvent]),
    anchors: await clients.vectors.read("anchors", [quakeEvent], "2027-04"),
  }), ["2027-04"]);
  expect(gone.nodes.map(node => [node.id, node.state, node.cold_month]).sort())
    .toEqual([[quakeEvent, "dormant", "2027-04"], [C1, "dormant", "2027-04"]].sort());
  expect(gone.links.map(edge => edge.kind).sort()).toEqual(["follows", "member_of"]);
  expect(gone.events).toEqual([]);
  expect(gone.signatures).toMatchObject([
    { event_id: quakeEvent, cold_month: "2027-04", founder_story_id: "news-01", founder_day: "2026-12-20" }]);
  expect(gone.signatures[0]!.text).toContain("azure");
  expect(gone.anchors).toHaveLength(1);

  // Four months after it went dormant, the port city reports again, and so does the cup.
  const third = await run("2027-08-20", [
    on("2027-08-19", "news-06", "Port Azure reopens after quake", 1),
    on("2027-08-19", "news-07", "Cup final at Arena North", 2),
  ]);
  expect(third.lifecycle).toMatchObject({ recovered: 1, signed: 1 });
  const { tree } = await readPublished(harness, RECIPE, noon("2027-08-20"));
  expect(eventOf(tree, "news-06")).toBe(quakeEvent);
  expect(eventOf(tree, "news-07")).not.toBe(cupEvent);
  const back = tree.events.get(quakeEvent)!;
  expect([back.topic_id, back.state, back.founder_story_id, back.founder_day])
    .toEqual([TOPIC, "emerging", "news-01", "2026-12-20"]);
  expect(third.growth.changes.changes().map(change => `${change.op} ${change.level} ${change.subject_id}`))
    .toContain(`recover event ${quakeEvent}`);
  const kept = await inspect("2027-08-20", async clients => ({
    signatures: await clients.vectors.read("signatures", [quakeEvent]), links: await clients.linksFrom(C4),
  }));
  expect(kept.signatures).toEqual([]);
  expect(kept.links.map(edge => [edge.kind, edge.target_id])).toContainEqual(["follows", C1]);
}, 120_000);

test("a match older than the cold months kept is checked against its founding story, and signatures expire", async () => {
  const final = on("2026-12-20", "news-04", "Cup rematch planned at Arena North", 4);
  const stories = [quake, rescue, cup, final];
  await run("2026-12-24", stories, { placed: { "news-01": C1, "news-02": C1, "news-03": C3, "news-04": C3 } });
  const { tree: first } = await readPublished(harness, RECIPE);
  const [quakeEvent, cupEvent] = [eventOf(first, "news-01"), eventOf(first, "news-03")];
  const second = await run("2027-01-20", [on("2027-01-19", "news-05", "Chip plant opens")]);
  expect(second.lifecycle).toMatchObject({ signed: 2 });

  // Fourteen months on, that month's anchors have left the snapshot, and the founding story is read again.
  const third = await run("2028-03-20", [on("2028-03-19", "news-06", "Port Azure reopens after quake")], {
    published: stories,
  });
  expect(third.manifest.assets.filter(asset => asset.name.startsWith("cold-2027-01"))).toEqual([]);
  const back = (await readPublished(harness, RECIPE, noon("2028-03-20"))).tree;
  expect(eventOf(back, "news-06")).toBe(quakeEvent);
  // An event no topic holds counts as recovered too.
  expect(back.events.get(quakeEvent)!.topic_id).toBeNull();
  expect(third.lifecycle.recovered).toBe(1);

  // Past the signature months the cup's stub and signature go; the quake, dormant again, keeps its first founder.
  const fourth = await run("2029-03-20", [on("2029-03-19", "news-07", "Chip plant opens")]);
  expect(fourth.lifecycle).toMatchObject({ signed: 1, expired: 1 });
  const left = await inspect("2029-03-20", async clients => ({
    nodes: (await clients.graph.readNodes([quakeEvent, cupEvent])).nodes,
    signatures: await clients.vectors.read("signatures", [quakeEvent, cupEvent]),
  }));
  expect(left.nodes.map(node => node.id)).toEqual([quakeEvent]);
  expect(left.signatures).toMatchObject([
    { event_id: quakeEvent, cold_month: "2029-03", founder_story_id: "news-01", founder_day: "2026-12-20" }]);
}, 120_000);

test("a report that shares no name with a dormant event starts a new one, however alike they read", async () => {
  await run("2026-12-24", [quake, rescue], { placed: { "news-01": C1, "news-02": C1 } });
  const quakeEvent = eventOf((await readPublished(harness, RECIPE)).tree, "news-01");
  await run("2027-01-20", [on("2027-01-19", "news-05", "Chip plant opens")]);
  await run("2027-04-20", [on("2027-04-19", "news-08", "Quake shakes Lorimer Bay")]);
  const { tree } = await readPublished(harness, RECIPE, noon("2027-04-20"));
  expect(eventOf(tree, "news-08")).not.toBe(quakeEvent);
}, 120_000);

test("a dormant event comes back by the fixed rule, whatever the scorer in force says", async () => {
  await run("2026-12-24", [quake, rescue], { placed: { "news-01": C1, "news-02": C1 } });
  const quakeEvent = eventOf((await readPublished(harness, RECIPE)).tree, "news-01");
  await run("2027-01-20", [on("2027-01-19", "news-05", "Chip plant opens")]);
  // Only joins into hot events are judged, so no scorer is gated on dormant ones. This one refuses every candidate.
  const scorer: JoinScorer = { features: ["similarity"], means: [0], scales: [1], weights: [0], intercept: -30, cut: 0.5 };
  const third = await run("2027-04-20", [on("2027-04-19", "news-12", "Port Azure reopens after quake")], { scorer });
  const { tree } = await readPublished(harness, RECIPE, noon("2027-04-20"));
  expect(eventOf(tree, "news-12")).toBe(quakeEvent);
  const fixedRule = expect.stringMatching(/^join-/);
  expect(tree.clusters.get(tree.stories.get("news-12")!.cluster_id)!.weight)
    .toEqual({ value: expect.any(Number), version: fixedRule });
  expect(third.growth.changes.changes().filter(change => change.op === "recover" || change.op === "join")
    .map(change => [change.op, change.rule_version])).toEqual([["recover", fixedRule], ["join", fixedRule]]);
}, 120_000);

test("a new edition of a recurring series does not bring an earlier one back", async () => {
  const level = on("2026-12-20", "news-09", "Port Azure dam water level at 10 feet", 1);
  await run("2026-12-24", [level, rescue], { placed: { "news-09": C1, "news-02": C1 } });
  const dam = eventOf((await readPublished(harness, RECIPE)).tree, "news-09");
  await run("2027-01-20", [on("2027-01-19", "news-05", "Chip plant opens")]);
  const third = await run("2027-04-20", [on("2027-04-19", "news-10", "Port Azure dam water level at 12 feet")], {
    published: [level],
  });
  expect(third.lifecycle.recovered).toBe(0);
  expect(eventOf((await readPublished(harness, RECIPE, noon("2027-04-20"))).tree, "news-10")).not.toBe(dam);
}, 120_000);

test("a recipe change replaces a cold month of the other recipe, and recovery reads the founding story", async () => {
  const final = on("2026-12-20", "news-04", "Cup rematch planned at Arena North", 4);
  const stories = [quake, rescue, cup, final];
  await run("2026-12-24", stories, { placed: { "news-01": C1, "news-02": C1, "news-03": C3, "news-04": C3 } });
  const { tree: first } = await readPublished(harness, RECIPE);
  const [quakeEvent, cupEvent] = [eventOf(first, "news-01"), eventOf(first, "news-03")];
  // A copy keeps the cup shown without counting, while the quake goes quiet.
  const copy = { ...on("2027-01-07", "news-09", cup.title), summary: cup.summary };
  await run("2027-01-08", [copy], { placed: { "news-09": C3 } });
  // The same month, another recipe: the month made under the first one is replaced.
  await run("2027-01-30", [on("2027-01-29", "news-10", "Chip plant opens")], {
    recipe: OTHER_RECIPE, published: stories,
  });
  const anchors = await inspect("2027-01-30",
    clients => clients.vectors.read("anchors", [quakeEvent, cupEvent], "2027-01"), ["2027-01"], OTHER_RECIPE);
  expect(anchors.map(row => row.event_id)).toEqual([cupEvent]);

  await run("2027-02-01", [on("2027-01-31", "news-11", "Port Azure reopens after quake")], {
    recipe: OTHER_RECIPE, published: stories,
  });
  const { tree } = await readPublished(harness, OTHER_RECIPE, noon("2027-02-01"));
  expect(eventOf(tree, "news-11")).toBe(quakeEvent);

  // Another recipe change embeds the founding story again, so the founder does not move to the new report.
  const third: EncoderRecipe = { ...RECIPE, event_prefix: "event once more: " };
  await run("2027-02-02", [on("2027-01-31", "news-11", "Port Azure reopens after quake")], {
    recipe: third, published: stories,
  });
  const rebuilt = await readPublished(harness, third, noon("2027-02-02"));
  const founder = rebuilt.eventRows.find(row => row.event_id === quakeEvent)!.founder as number[];
  expect(founder.map(value => Math.round(value * 1000))).toEqual(degrees(0).map(value => Math.round(value * 1000)));
}, 120_000);
