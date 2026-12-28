/** Does a topic job run keep one strict tree with lasting IDs across snapshots, moves, placements and failed publishes? */
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { readSnapshotDraft, writeSnapshotDraft } from "@idhazh/persist-state/directory";
import { GRAPH_CONTRACT_VERSION } from "@idhazh/store-graph/contracts";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { createTopicApp } from "../src/create-topic-app";
import {
  BUILD_TOPIC_MAP_PATH, TopicMapSchema, TRACK_TOPICS_VERSION, type Story,
} from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import {
  ASSIGN_EVENT_TOPICS_PATH, AssignEventTopicsResponseSchema, LINK_STORY_EVENTS_PATH, LinkStoryEventsResponseSchema,
  PLACE_NEW_STORIES_PATH, REVISE_EVENT_TREE_PATH, REVISE_TOPIC_TREE_PATH, ReviseEventTreeResponseSchema,
  ReviseTopicTreeResponseSchema,
} from "../src/declare-tree-stage-contracts";
import type { StoryNameRule } from "../src/declare-fact-settings";
import { keepStoryFacts } from "../src/keep-story-facts";
import type { StoryEncoder } from "../src/encode-story-texts";
import type { FactGatherer } from "../src/link-with-story-facts";
import { nameVectorRecipe } from "../src/name-vector-recipe";
import { listStoreListeners, ownStoreListener } from "../src/own-store-listener";
import { encodeMembership } from "../src/resolve-cluster-membership";
import { publishPlacement } from "../src/run-tree-placement";
import { readViewFacts } from "../src/read-view-facts";
import {
  eventOf, membership, NOW, openTreeHarness, readPublished, repository, runTreeJob, story, TREE, WINDOW,
  type Clients, type TreeHarness,
} from "./run-tree-job";
import { storyFacts } from "./state-story-facts";

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const TOPIC = "11111111-1111-4111-8111-111111111111";

const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180), 0, 0];
// Each headline's recorded vector: a chain drifting from its first report, and unrelated stories.
const VECTORS: [string, number[]][] = [
  ["Quake hits port city", degrees(0)], ["Rescuers search rubble", degrees(7)], ["Aid reaches quake city", degrees(14)],
  ["Rebuilding plan set", degrees(28)], ["Insurers count losses", degrees(42)], ["Cup final tonight", [0, 0, 1, 0]],
  ["Rate decision due", [0, 0, 0, 1]], ["Chip plant opens", [0, -1, 0, 0]], ["Harbour reopens", degrees(-22)],
  // Two topics' founding stories, and one event between them, each far enough from the others to stand alone.
  ["Canal lock repairs", degrees(-28)], ["Dredging contract signed", degrees(28)], ["Shipping fees reviewed", degrees(0)],
];
const encode = async (texts: readonly string[]) =>
  texts.map(text => VECTORS.find(([title]) => text.includes(title))?.[1] ?? null);

const quake = story("news-01", "Quake hits port city", 1);
const STORIES = [
  quake, { ...story("news-02", "Quake hits port city", 2), summary: quake.summary },
  story("news-03", "Rescuers search rubble", 3), story("news-04", "Aid reaches quake city", 4),
  story("news-05", "Rebuilding plan set", 5), story("news-06", "Insurers count losses", 6),
  story("news-07", "Cup final tonight", 7),
];
const IDENTITY = {
  model_id: "example/encoder", revision: "0".repeat(40), dimensions: 4, max_tokens: 512, preset_sha256: "a".repeat(64),
};
const STUB_ENCODER = { identity: IDENTITY, encode } as unknown as StoryEncoder;
const cluster = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [C1, C2, C3, C4, C9, C10] = [cluster(1), cluster(2), cluster(3), cluster(4), cluster(9), cluster(10)];
// The service placed every story but the last.
const PLACED: Record<string, string> = {
  "news-01": C1, "news-02": C1, "news-03": C1, "news-04": C2, "news-05": C3, "news-06": C4,
};

let settings: TrackTopicsSettings;
let harness: TreeHarness;
let logs: string[];

beforeAll(async () => {
  settings = { ...await loadTrackTopicsSettings(repository), tree: TREE };
});
beforeEach(async () => {
  harness = await openTreeHarness();
  logs = [];
});
afterEach(async () => {
  await harness.close();
});

const run = (input: {
  stories?: Story[]; placed?: Record<string, string>; merged?: Record<string, string>; recipe?: EncoderRecipe;
  beforeLink?: () => Promise<void>; wrap?: (clients: Clients) => Clients;
} = {}) => runTreeJob(harness, {
  stories: STORIES, placed: PLACED, recipe: RECIPE, encode, settings, log: message => logs.push(message), ...input,
});

const published = (recipe = RECIPE) => readPublished(harness, recipe);

const ids = (tree: Awaited<ReturnType<typeof published>>["tree"]) =>
  [tree.stories, tree.clusters, tree.events, tree.topics].flatMap(nodes => [...nodes.keys()]).sort();

/** Saved topics, as a full fit would leave them. */
const seedTopics = (recipe: EncoderRecipe, topics: readonly { id: string; name: string; angle: number }[]) =>
  harness.withJob(async clients => {
    const load = await clients.state.load({ allow_empty_start: true });
    const directory = { relative: load.directory, path: join(harness.root, load.directory) };
    await clients.graph.open(load.directory);
    await clients.graph.upsertNodes(topics.map(({ id, name, angle }) => ({
      id, kind: "topic" as const, name, state: null, created_at: NOW.toISOString(), last_report_at: null,
      retired_at: null, cold_month: null,
      props: {
        centroid: degrees(angle), assign_threshold: 0.9, first_seen: "2026-12-19", keywords: [], summary: null,
        label_reason: null, named_after: [], runs_seen: 1, fitted_on: "2026-12-19",
      },
    })));
    const checkpoint = await clients.graph.checkpoint(7, 24);
    const draft = await readSnapshotDraft(directory);
    await writeSnapshotDraft(directory, { ...draft, encoder: recipe, integrity: "valid", files: [checkpoint.file!] });
    await clients.state.publish(load.directory, load.head);
  });

const seedTopic = (recipe = RECIPE) => seedTopics(recipe, [{ id: TOPIC, name: "Quake recovery", angle: 0 }]);

/** Another run publishing the loaded tree again first; returns its snapshot ID. */
const publishRival = () => harness.withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: false });
  const directory = { relative: load.directory, path: join(harness.root, load.directory) };
  const draft = await readSnapshotDraft(directory);
  await writeSnapshotDraft(directory, { ...draft, integrity: "valid" });
  return (await clients.state.publish(load.directory, load.head)).snapshot_id;
});

/** The recipe the topic service computes, which a placement run must find in the snapshot. */
const serviceRecipe = () => nameVectorRecipe(settings.encoder, IDENTITY, "float32");

/** A placement run as its workflow makes it, with the topic service and the stores in this process. */
const place = (
  stories: Story[], placed: Record<string, string>, beforePost?: () => Promise<void>,
  facts?: { gather: FactGatherer; rule: StoryNameRule },
) =>
  harness.withJob(async clients => {
    const paths: string[] = [];
    const codes: (string | null)[] = [];
    const app = createTopicApp({
      settings: facts === undefined ? settings : { ...settings, fact_names: facts.rule }, targets: {},
      prompts: { label: "", digest: "", briefing: "", explain: "" }, generate: null, generation: null,
      score: null, writeEvent: event => codes.push(event.data.code), encoder: STUB_ENCODER,
      tree: { precision: "float32", clients: () => clients, readDays: async () => stories },
    });
    const published = publishPlacement({
      root: harness.root, window: WINDOW, stories, membership: encodeMembership(membership(stories, placed)),
      settings, allowEmptyStart: false, now: NOW, clients, gatherFacts: facts?.gather ?? null,
      log: message => logs.push(message),
      post: async (path, body, schema) => {
        paths.push(path);
        await beforePost?.();
        const response = await app.fetch(new Request(`http://127.0.0.1${path}`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        }));
        if (response.status !== 200) throw new Error(`${path} refused with status ${response.status}`);
        return schema.parse(await response.json());
      },
    });
    const outcome = await published.then(result => ({ result, error: null }), (error: unknown) => ({ result: null, error }));
    await app.close();
    return { ...outcome, paths, codes };
  });

test("a run builds one strict tree, and a second run on the same days changes no ID", async () => {
  await seedTopic();
  await run();
  const first = await published();
  const { tree } = first;

  const [quakeEvent, losses, final] = ["news-01", "news-06", "news-07"].map(id => eventOf(tree, id));
  expect(new Set([quakeEvent, losses, final]).size).toBe(3);
  expect([...tree.events.get(quakeEvent!)!.cluster_ids].sort()).toEqual([C1, C2, C3]);
  // It matches the newest reports of the chain but not its first one, so it starts its own event.
  expect([...tree.events.get(losses!)!.cluster_ids]).toEqual([C4]);
  expect(eventOf(tree, "news-02")).toBe(quakeEvent!);
  expect(tree.stories.get("news-02")!.contributes).toBe(false);
  expect(first.eventRows.find(row => row.event_id === quakeEvent)!.count).toBe(4);
  expect(tree.events.get(quakeEvent!)!.topic_id).toBe(TOPIC);
  expect(tree.events.get(losses!)!.topic_id).toBeNull();

  const again = await run();
  expect(again.growth.changes.changes()).toEqual([]);
  expect(ids((await published()).tree)).toEqual(ids(tree));
}, 120_000);

test("the service's later placement, split and rename move members and keep IDs through aliases", async () => {
  await run();
  const before = (await published()).tree;
  const unplaced = before.stories.get("news-07")!.cluster_id;
  const [quakeEvent, lossesEvent, finalEvent] = ["news-01", "news-06", "news-07"].map(id => eventOf(before, id));

  // The service places the last story, splits one report off, and renames a cluster a new report then joins.
  const stories = [...STORIES, story("news-08", "Rate decision due", 8)];
  const placed = { ...PLACED, "news-03": C9, "news-07": C4, "news-05": C10, "news-08": C10 };
  const next = await run({ stories, placed });
  const after = (await published()).tree;
  expect(["news-07", "news-03", "news-05", "news-08"].map(id => after.stories.get(id)!.cluster_id))
    .toEqual([C4, C9, C10, C10]);
  expect([C9, C10].map(id => after.clusters.get(id)!.event_id)).toEqual([quakeEvent!, quakeEvent!]);
  expect(after.events.has(finalEvent!)).toBe(false);
  const resolved = await harness.withJob(async clients => {
    const load = await clients.state.load({ allow_empty_start: false });
    await clients.graph.open(load.directory);
    return clients.graph.resolveIds([unplaced, finalEvent!, C3]);
  });
  expect(Object.fromEntries(resolved)).toEqual({ [unplaced]: C4, [finalEvent!]: lossesEvent!, [C3]: C10 });
  const changes = next.growth.changes.changes().map(change => `${change.op} ${change.level} ${change.subject_id}`);
  expect(changes.sort()).toEqual([
    `join story_cluster ${C9}`, `merge event ${lossesEvent}`, `merge story_cluster ${C4}`,
    `merge story_cluster ${C10}`, "reassign story news-03",
  ].sort());
}, 120_000);

test("a cluster that loses a report while a new one joins it is kept, not merged away and made again", async () => {
  const stories = [quake, story("news-07", "Cup final tonight", 7)];
  await run({ stories, placed: { "news-01": C1, "news-07": C2 } });
  const next = await run({
    stories: [...stories, story("news-03", "Rescuers search rubble", 3)],
    placed: { "news-01": C2, "news-07": C2, "news-03": C1 },
  });
  const { tree, eventRows } = await published();
  expect(["news-01", "news-03"].map(id => tree.stories.get(id)!.cluster_id)).toEqual([C2, C1]);
  // The report that left takes its vector with it.
  expect(eventRows.find(row => row.event_id === eventOf(tree, "news-03"))!.count).toBe(1);
  const changes = next.growth.changes.changes().map(change => `${change.op} ${change.subject_id}`);
  expect(changes).toContain("reassign news-01");
  expect(changes.filter(change => change.startsWith("merge"))).toEqual([]);
}, 120_000);

test("a split, a swap and a service merge publish when new reports join the clusters losing theirs", async () => {
  const stories = [
    quake, story("news-03", "Rescuers search rubble", 3), story("news-05", "Rebuilding plan set", 5),
    story("news-06", "Insurers count losses", 6), story("news-07", "Cup final tonight", 7),
  ];
  await run({ stories, placed: { "news-01": C1, "news-03": C1, "news-05": C2, "news-07": C3, "news-06": C4 } });
  // C1 splits off all its reports and takes a new one, C2 and C3 swap theirs and take new ones, and C4 merges into C2.
  const placed = {
    "news-01": C9, "news-03": C9, "news-08": C1, "news-05": C3, "news-04": C3, "news-07": C2, "news-09": C2,
    "news-06": C2,
  };
  const later = [
    ...stories, story("news-04", "Aid reaches quake city", 4), story("news-08", "Rate decision due", 8),
    story("news-09", "Chip plant opens", 9),
  ];
  const next = await run({ stories: later, placed, merged: { [C4]: C2 } });
  const { tree } = await published();
  expect(Object.fromEntries([...tree.stories.values()].map(row => [row.id, row.cluster_id]))).toEqual(placed);
  expect(next.growth.changes.changes().filter(change => change.op === "merge" && change.level === "story_cluster")
    .flatMap(change => change.from_ids)).toEqual([C4]);
}, 120_000);

test("a split part is judged without its own reports in the event it left", async () => {
  const stories = [quake, story("news-05", "Rebuilding plan set", 5), story("news-06", "Insurers count losses", 6)];
  await run({ stories, placed: { "news-01": C1, "news-05": C1, "news-06": C1 } });
  await run({ stories, placed: { "news-01": C1, "news-05": C9, "news-06": C9 } });
  const { tree } = await published();
  expect(tree.stories.get("news-05")!.cluster_id).toBe(C9);
  expect(eventOf(tree, "news-05")).not.toBe(eventOf(tree, "news-01"));
}, 120_000);

test("a story leaving a surviving cluster is recorded, and a renamed founding cluster stays the founder", async () => {
  const stories = [quake, story("news-04", "Aid reaches quake city", 4), story("news-07", "Cup final tonight", 7)];
  await run({ stories, placed: { "news-01": C1, "news-04": C2, "news-07": C3 } });
  // C1 merges into C2, C2's own report leaves for C10, and C3 is renamed to C9.
  const next = await run({ stories, placed: { "news-01": C2, "news-04": C10, "news-07": C9 } });
  const { tree } = await published();
  expect(next.growth.changes.changes().filter(change => change.op === "reassign").map(change => change.subject_id))
    .toEqual(["news-04"]);
  expect([eventOf(tree, "news-01"), eventOf(tree, "news-07")].map(id => tree.events.get(id)!.founder_cluster_id))
    .toEqual([C2, C9]);
}, 120_000);

test("a failed publish keeps the last snapshot, the retry mints the same IDs and a moved head is regrown", async () => {
  await run();
  const base = (await published()).load.manifest!.snapshot_id;
  const stories = [...STORIES, story("news-08", "Rate decision due", 8)];
  const minted: string[] = [];
  const watch = (clients: Clients): Clients => ({
    ...clients,
    graph: {
      ...clients.graph,
      recordChanges: async changes => {
        minted.push(...changes.filter(change => change.op === "create").map(change => change.subject_id));
        await clients.graph.recordChanges(changes);
      },
    },
  });
  harness.release.interruptUploads(name => name.startsWith("manifest-"));
  await expect(run({ stories, wrap: watch })).rejects.toThrow();
  expect((await published()).load.manifest!.snapshot_id).toBe(base);

  harness.release.interruptUploads(() => false);
  await run({ stories, wrap: watch });
  expect(minted).toHaveLength(2);
  expect(minted[1]).toBe(minted[0]);
  expect(eventOf((await published()).tree, "news-08")).toBe(minted[0]!);

  let rival: string | null = null;
  const more = [...stories, story("news-09", "Chip plant opens", 9)];
  const result = await run({
    stories: more,
    beforeLink: async () => {
      rival ??= await publishRival();
    },
  });
  expect(result.manifest.base_snapshot_id).toBe(rival!);
  expect(logs).toHaveLength(1);
}, 120_000);

test("a placement run links new stories into events, keeps every ID and places them in saved topics", async () => {
  const recipe = serviceRecipe();
  await seedTopic(recipe);
  await run({ recipe });
  const before = await published(recipe);
  const quakeEvent = eventOf(before.tree, "news-01");

  const stories = [
    ...STORIES, story("news-10", "Rescuers search rubble again", 10), story("news-11", "Harbour reopens", 11),
    story("news-12", "Rate decision due", 12),
  ];
  const { result, paths } = await place(stories, PLACED);
  const { tree, load } = await published(recipe);

  expect(load.manifest!.base_snapshot_id).toBe(before.load.manifest!.snapshot_id);
  expect(eventOf(tree, "news-10")).toBe(quakeEvent);
  expect(ids(tree)).toEqual(expect.arrayContaining(ids(before.tree)));
  for (const { story_id } of STORIES) expect(eventOf(tree, story_id)).toBe(eventOf(before.tree, story_id));
  expect(tree.events.get(eventOf(tree, "news-11"))!.topic_id).toBe(TOPIC);
  expect(tree.events.get(eventOf(tree, "news-12"))!.topic_id).toBeNull();
  expect(result!.placement).toMatchObject({
    joined_clusters: 1, new_events: 2, placed: 1, topic_coverage: { new_clusters: 3, uncovered: 1 },
  });
  // One request to a service holding no model but the encoder, and the saved topic keeps its fit.
  expect(paths).toEqual([PLACE_NEW_STORIES_PATH]);
  expect(tree.topics.get(TOPIC)).toMatchObject({ fitted_on: "2026-12-19", runs_seen: 1, centroid: degrees(0) });
}, 120_000);

const named = (id: string) => storyFacts(id, ["Anita Desai"], ["Anita Desai"]);
const RULE: StoryNameRule = { name_labels: ["PERSON"], name_words: 8, name_fields: ["who"] };
const WITH_ARRIVAL = [...STORIES, story("news-12", "Rate decision due", 12)];

/** A tree built without facts, then a placement run that takes them. */
async function placeWithFacts() {
  const recipe = serviceRecipe();
  await run({ recipe });
  // news-07 reached the tree before its facts did; news-99 is not published yet.
  const gathered = {
    stories: new Map(["news-07", "news-12", "news-99"].map(id => [id, named(id)])),
    artifacts: new Map([[101, ["news-12"]], [102, ["news-07"]], [103, ["news-99"]]]), listed: [101, 102, 103],
    complete: true, rejected: 0, failed: 0,
  };
  await place(WITH_ARRIVAL, PLACED, undefined, { gather: async () => gathered, rule: RULE });
  return recipe;
}

test("a placement run takes the digest runs' facts: their names join the story and its event, and its row keeps them", async () => {
  const recipe = await placeWithFacts();
  const { tree, load, storyRows } = await published(recipe);

  expect(load.manifest!.consumed_facts).toEqual([101, 102]);
  for (const id of ["news-07", "news-12"]) {
    expect(tree.stories.get(id)!.names).toContainEqual(["anita desai"]);
    expect(tree.events.get(eventOf(tree, id))!.names).toContainEqual(["anita desai", 1]);
    expect(storyRows.find(row => row.story_id === id)!.facts).toEqual(keepStoryFacts(named(id), RULE));
  }
}, 120_000);

test("a recipe change carries each row's facts into the rewritten weeks", async () => {
  const recipe = { ...await placeWithFacts(), event_prefix: "event again: " };
  // The nightly run that meets the new recipe: its artifacts were consumed, so it gathers none.
  await run({ recipe, stories: WITH_ARRIVAL });
  const { load, storyRows } = await published(recipe);

  expect(load.manifest!.consumed_facts).toEqual([101, 102]);
  expect(storyRows.filter(row => row.facts !== null).map(row => row.story_id).sort()).toEqual(["news-07", "news-12"]);
  expect(storyRows.find(row => row.story_id === "news-07")!.facts).toEqual(keepStoryFacts(named("news-07"), RULE));
}, 120_000);

test("a placement run marks a new event's second topic in the published tree, which the view reads", async () => {
  const recipe = serviceRecipe();
  const [canal, dredging] = [TOPIC, "22222222-2222-4222-8222-222222222222"];
  await seedTopics(recipe, [{ id: canal, name: "Canal works", angle: -10 },
    { id: dredging, name: "Harbour dredging", angle: 9 }]);
  const founders = [story("news-20", "Canal lock repairs", 1), story("news-21", "Dredging contract signed", 2)];
  const placed = { "news-20": cluster(20), "news-21": cluster(21) };
  await run({ recipe, stories: founders, placed });

  await place(
    [...founders, story("news-22", "Canal works: Shipping fees reviewed", 3),
      story("news-23", "Canal works: Shipping fees reviewed", 4, "More.")],
    { ...placed, "news-22": cluster(22), "news-23": cluster(22) },
  );
  const { tree } = await published(recipe);
  const between = tree.events.get(eventOf(tree, "news-22"))!;
  expect([between.topic_id, between.also_in]).toEqual([dredging, canal]);
  expect([...tree.events.values()].filter(event => event.also_in !== undefined)).toEqual([between]);
  const facts = await harness.withJob(async clients => {
    const load = await clients.state.load({ allow_empty_start: false });
    await clients.graph.open(load.directory);
    await clients.vectors.open(load.directory, recipe);
    return readViewFacts({
      graph: clients.graph, vectors: clients.vectors, window: WINDOW, now: NOW, settings: TREE,
      lifecycle: { recovered: 0, retired: 0 },
    });
  });
  expect(facts.events.find(event => event.event_id === between.id)!.also_topic_id).toBe(canal);
}, 120_000);

test("the build stage states what each multi-report event's reports say, and leaves a copy's facts out", async () => {
  const recipe = serviceRecipe();
  await run({ recipe });
  // news-02 is a copy of news-01, so what it states is not counted.
  const stated = (id: string, day: string) => [id, storyFacts(id, ["Anita Desai"], ["Anita Desai"], day)] as const;
  const gathered = {
    stories: new Map([stated("news-01", "2026-12-20"), stated("news-02", "2026-12-19"), stated("news-03", "2026-12-21")]),
    artifacts: new Map([[101, ["news-01", "news-02", "news-03"]]]), listed: [101], complete: true, rejected: 0, failed: 0,
  };
  await place(STORIES, PLACED, undefined, { gather: async () => gathered, rule: RULE });
  const facts = await harness.withJob(async clients => {
    const load = await clients.state.load({ allow_empty_start: false });
    await clients.graph.open(load.directory);
    await clients.vectors.open(load.directory, recipe);
    return readViewFacts({
      graph: clients.graph, vectors: clients.vectors, window: WINDOW, now: NOW, settings: TREE,
      lifecycle: { recovered: 0, retired: 0 },
    });
  });
  const { tree } = await published(recipe);
  const several = [...tree.events.values()].filter(event =>
    [...event.cluster_ids].flatMap(id => [...tree.clusters.get(id)!.story_ids]).length > 1);
  expect(facts.event_facts.map(record => record.event_id).sort()).toEqual(several.map(event => event.id).sort());
  const quake = facts.event_facts.find(record => record.event_id === eventOf(tree, "news-01"))!;
  expect(quake).toMatchObject({
    who: [{ value: "Anita Desai", story_ids: ["news-01", "news-03"] }],
    when: [{ value: "2026-12-20", story_ids: ["news-01"] }, { value: "2026-12-21", story_ids: ["news-03"] }],
  });
}, 120_000);

test("a placement whose base moved grows again once from the new snapshot", async () => {
  const recipe = serviceRecipe();
  await run({ recipe });
  let rival: string | null = null;
  const stories = [...STORIES, story("news-08", "Rate decision due", 8)];
  const { result, paths } = await place(stories, PLACED, async () => {
    rival ??= await publishRival();
  });
  expect(paths).toEqual([PLACE_NEW_STORIES_PATH, PLACE_NEW_STORIES_PATH]);
  expect(result!.manifest.base_snapshot_id).toBe(rival!);
  expect(logs.filter(message => message.includes("published first"))).toHaveLength(1);
}, 120_000);

test("a placement leaves a new encoder recipe to the map run and publishes nothing", async () => {
  await run();
  const head = (await published()).load.head;
  const { error, codes } = await place([...STORIES, story("news-08", "Rate decision due", 8)], PLACED);
  expect(String(error)).toContain("refused with status 500");
  expect(codes).toContain("RECIPE_CHANGED");
  expect((await published()).load.head).toBe(head);
}, 120_000);

test("a recipe change embeds the tree again and keeps every ID", async () => {
  await run();
  const before = ids((await published()).tree);
  const recipe = { ...RECIPE, event_prefix: "event again: " };
  await run({ recipe });
  const after = await published(recipe);
  expect(ids(after.tree)).toEqual(before);
  expect(after.load.manifest!.encoder).toEqual(recipe);
  expect(after.opened.stale).toEqual([]);
  expect(after.eventRows).toHaveLength(after.tree.events.size);
  expect(after.storyRows).toHaveLength(after.tree.stories.size);
}, 120_000);

test("the API stages grow the loaded tree and place its events", async () => {
  await harness.withJob(async clients => {
    const app = createTopicApp({
      settings, targets: {}, prompts: { label: "", digest: "", briefing: "", explain: "" }, generate: null,
      generation: null, score: null, writeEvent: () => {}, encoder: STUB_ENCODER,
      tree: { precision: "float32", clients: () => clients, readDays: async () => STORIES },
    });
    const post = async (path: string, body: object) => {
      const response = await app.fetch(new Request(`http://127.0.0.1${path}`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: TRACK_TOPICS_VERSION, ...body }),
      }));
      expect(response.status).toBe(200);
      return response.json();
    };
    const load = await clients.state.load({ allow_empty_start: true });
    const linked = LinkStoryEventsResponseSchema.parse(await post(LINK_STORY_EVENTS_PATH, {
      directory: load.directory, base_snapshot_id: null, stored_recipe: null, window: WINDOW, stories: STORIES,
      membership: encodeMembership(membership(STORIES, PLACED)),
    }));
    expect(linked).toMatchObject({ recipe_changed: false, unresolved_count: 0, new_events: 3, joined_clusters: 2 });
    expect(linked.recipe.preset).toBe(`${settings.encoder.preset_file}@${IDENTITY.preset_sha256}`);
    // Each join names the event's founding cluster first, for the judge's question.
    expect(linked.decisions.filter(one => one.joined).map(one => one.candidate!.members.map(member => member.cluster_id)))
      .toEqual([[C1], [C1, C2]]);
    expect(AssignEventTopicsResponseSchema.parse(await post(ASSIGN_EVENT_TOPICS_PATH, {
      base_snapshot_id: null, window: WINDOW, recipe_changed: false,
    }))).toMatchObject({ placed: 0, unplaced: 3 });
    expect(ReviseEventTreeResponseSchema.parse(await post(REVISE_EVENT_TREE_PATH, {
      base_snapshot_id: null, window: WINDOW, run_id: "1",
    }))).toMatchObject({ checked_events: 3, proposed_merges: 0, proposed_splits: 0, revisions: [] });
    // With no saved topics a full fit follows, so the topic pass leaves them to it.
    expect(ReviseTopicTreeResponseSchema.parse(await post(REVISE_TOPIC_TREE_PATH, {
      base_snapshot_id: null, window: WINDOW, run_id: "1", mode: "auto", previous: null, recipe_changed: false,
      intruder_results: [],
    }))).toMatchObject({ fit_due: true });
    const map = TopicMapSchema.parse(await post(BUILD_TOPIC_MAP_PATH, {
      window: WINDOW, stories: STORIES, mode: "auto", previous: null, base_snapshot_id: null, recipe_changed: false,
    }));
    expect([map.fit_reason, map.events.length, map.story_groups.length]).toEqual(["first_run", 3, 5]);
    await app.close();
  });
}, 120_000);

test("a job owns a store listener for a step and stops it after", async () => {
  const listeners = await listStoreListeners(repository);
  const supervision = { readiness_timeout_ms: 30_000, shutdown_timeout_ms: 10_000, forced_exit_timeout_ms: 5_000 };
  const health = await ownStoreListener(
    { root: repository, listener: listeners["store-graph"], supervision, signal: new AbortController().signal },
    async origin => (await fetch(new URL(`/api/${GRAPH_CONTRACT_VERSION}/get-store-graph-health`, origin))).json(),
  );
  expect(health).toMatchObject({ status: "ok", store_open: false });
}, 60_000);
