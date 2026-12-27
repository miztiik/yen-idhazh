import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deriveUrlKey, type StoryFacts } from "@idhazh/common-contracts";
import { STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import { loadStateConfig, type StateConfig } from "@idhazh/persist-state/config";
import { readSnapshotDraft, writeSnapshotDraft } from "@idhazh/persist-state/directory";
import { GRAPH_CONTRACT_VERSION } from "@idhazh/store-graph/contracts";
import { loadGraphConfig, type GraphConfig } from "@idhazh/store-graph/config";
import { VECTOR_CONTRACT_VERSION, type EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { loadVectorConfig, type VectorConfig } from "@idhazh/store-vectors/config";
import { createReleaseStore } from "../../persist-state/src/call-release-assets";
import { createStateApp } from "../../persist-state/src/create-state-app";
import { createMemoryRelease } from "../../persist-state/test/serve-memory-release";
import { createGraphApp } from "../../store-graph/src/create-graph-app";
import { createVectorApp } from "../../store-vectors/src/create-vector-app";
import { createGraphClient } from "../src/call-graph-api";
import { createStateClient } from "../src/call-state-api";
import { createVectorClient } from "../src/call-vector-api";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import type { TreeSettings } from "../src/declare-tree-settings";
import { readTopicTree } from "../src/map-tree-records";
import { listStoreListeners, ownStoreListener } from "../src/own-store-listener";
import { createStoreCall } from "../src/post-store-operation";
import type { ClusterMembership } from "../src/resolve-cluster-membership";
import { updateTreeSnapshot, type TreeRunInput } from "../src/update-tree-snapshot";

const repository = resolve(import.meta.dir, "../../..");
// Scratch stays in the checkout's ignored run folder.
const scratch = join(repository, "backend/var/topic-tree-test");
const NOW = new Date("2026-12-24T12:00:00Z");
const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const TREE: TreeSettings = {
  founder_floor: 0.75, recent_members: 2, retrieval_candidates: 15, fingerprint_match_floor: 0.9,
  name_labels: ["PERSON", "ORG", "GPE"], change_retention_days: 7, change_months: 24, vector_batch_rows: 200,
  graph_batch_records: 1000, facts: { lookback_days: 8, branch: "main" },
};
const TOPIC = "11111111-1111-4111-8111-111111111111";

const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180), 0, 0];
// Each headline's recorded vector: a chain drifting from its first report, and unrelated stories.
const VECTORS: [string, number[]][] = [
  ["Quake hits port city", degrees(0)], ["Rescuers search rubble", degrees(7)], ["Aid reaches quake city", degrees(14)],
  ["Rebuilding plan set", degrees(28)], ["Insurers count losses", degrees(42)], ["Cup final tonight", [0, 0, 1, 0]],
  ["Rate decision due", [0, 0, 0, 1]], ["Chip plant opens", [0, -1, 0, 0]],
];

const story = (id: string, title: string, hour: number, summary = `${title}.`): Story => ({
  story_id: id, date: "2026-12-20", published_at: `2026-12-20T${String(hour).padStart(2, "0")}:00:00Z`,
  source_id: id, source_name: "Wire", title, summary, url: `https://example.test/${id}`, same_story_as: null,
  ran_earlier: [],
});
const quake = story("news-01", "Quake hits port city", 1);
const STORIES = [
  quake, { ...story("news-02", "Quake hits port city", 2), summary: quake.summary },
  story("news-03", "Rescuers search rubble", 3), story("news-04", "Aid reaches quake city", 4),
  story("news-05", "Rebuilding plan set", 5), story("news-06", "Insurers count losses", 6),
  story("news-07", "Cup final tonight", 7),
];
const cluster = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [C1, C2, C3, C4, C9, C10] = [cluster(1), cluster(2), cluster(3), cluster(4), cluster(9), cluster(10)];
// The service placed every story but the last.
const PLACED: Record<string, string> = {
  "news-01": C1, "news-02": C1, "news-03": C1, "news-04": C2, "news-05": C3, "news-06": C4,
};

function membership(stories: readonly Story[], placed: Record<string, string>): ClusterMembership {
  const known = stories.filter(row => placed[row.story_id] !== undefined);
  return {
    clusterOf: new Map(known.map(row => [deriveUrlKey(row.url), placed[row.story_id]!])),
    acceptedAt: new Map(known.map(row => [deriveUrlKey(row.url), new Date(row.published_at!).toISOString()])),
    mergedInto: new Map(),
  };
}

const facts = (story_key: string): StoryFacts => ({
  version: "2026-12-27", story_key, entities: [{ text: "Acme", label: "ORG" }], who: ["Acme"], did: "say",
  whom: [], where: [], when_from: null, when_to: null, when_precision: null, negated: false, planned: false,
  evidence_sentence: "Acme said the quake closed its port.", text_fingerprint: null, fingerprint_complete: false,
});

let stateConfig: StateConfig, vectorConfig: VectorConfig, graphConfig: GraphConfig, settings: TrackTopicsSettings;
let root: string;
let release: ReturnType<typeof createMemoryRelease>;
let logs: string[];

beforeAll(async () => {
  [stateConfig, vectorConfig, graphConfig, settings] = await Promise.all([
    loadStateConfig(repository), loadVectorConfig(repository), loadGraphConfig(repository),
    loadTrackTopicsSettings(repository),
  ]);
});
beforeEach(async () => {
  root = join(scratch, randomUUID());
  await mkdir(root, { recursive: true });
  release = createMemoryRelease("owner/repo");
  logs = [];
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** One job's three services, in this process, sharing the release as a job shares GitHub. */
function startJob() {
  const state = createStateApp({
    config: stateConfig, root, writeEvent: () => {},
    store: createReleaseStore({
      token: "test-token", repository: "owner/repo", tag: stateConfig.release_tag,
      committer: { name: "tester", email: "tester@example.invalid" }, fetch: release.fetch,
    }),
  });
  const vectors = createVectorApp({ config: vectorConfig, root, now: () => NOW, writeEvent: () => {} });
  const graph = createGraphApp({ config: graphConfig, root, now: () => NOW, writeEvent: () => {} });
  const call = (service: string, version: string, app: { fetch: (request: Request) => Response | Promise<Response> }) =>
    createStoreCall({
      service, origin: "http://127.0.0.1", version, maxResponseBytes: 64_000_000,
      signal: new AbortController().signal, send: async request => app.fetch(request),
    });
  return {
    clients: {
      state: createStateClient(call("persist-state", STATE_CONTRACT_VERSION, state)),
      vectors: createVectorClient(call("store-vectors", VECTOR_CONTRACT_VERSION, vectors), TREE.vector_batch_rows),
      graph: createGraphClient(call("store-graph", GRAPH_CONTRACT_VERSION, graph),
        { batchRecords: TREE.graph_batch_records, readRecords: 1000 }),
    },
    close: async () => {
      await vectors.close();
      await graph.close();
      await state.close();
    },
  };
}
type Clients = ReturnType<typeof startJob>["clients"];

async function withJob<Result>(work: (clients: Clients) => Promise<Result>): Promise<Result> {
  const job = startJob();
  try {
    return await work(job.clients);
  } finally {
    await job.close();
  }
}

function run(input: {
  stories?: Story[]; placed?: Record<string, string>; recipe?: EncoderRecipe; facts?: StoryFacts[];
  duringFacts?: () => Promise<void>; wrap?: (clients: Clients) => Clients;
} = {}) {
  const stories = input.stories ?? STORIES;
  return withJob(clients => updateTreeSnapshot({
    root, window: { from: "2026-12-20", to: "2026-12-24" }, stories,
    membership: membership(stories, input.placed ?? PLACED),
    readFacts: async consumed => {
      await input.duringFacts?.();
      return { facts: new Map((input.facts ?? []).map(row => [row.story_key, row])), consumed: [...consumed] };
    },
    recipe: input.recipe ?? RECIPE,
    encode: async texts => texts.map(text => VECTORS.find(([title]) => text.includes(title))?.[1] ?? null),
    readDays: async days => stories.filter(row => days.includes(row.date)),
    settings: { events: settings.events, tree: TREE, labelReuseOverlap: settings.cadence.label_reuse_overlap },
    allowEmptyStart: true, clients: (input.wrap ?? (held => held))(clients), now: () => NOW,
    log: message => logs.push(message),
  } satisfies TreeRunInput));
}

const published = (recipe = RECIPE) => withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: false });
  await clients.graph.open(load.directory);
  const tree = await readTopicTree(clients.graph);
  const opened = await clients.vectors.open(load.directory, recipe);
  const eventRows = await clients.vectors.read("events", [...tree.events.keys()]);
  const storyRows = await clients.vectors.read("stories", [...tree.stories.keys()]);
  return { load, tree, opened, eventRows, storyRows };
});

const eventOf = (tree: Awaited<ReturnType<typeof published>>["tree"], storyId: string) =>
  tree.clusters.get(tree.stories.get(storyId)!.cluster_id)!.event_id;

const ids = (tree: Awaited<ReturnType<typeof published>>["tree"]) =>
  [tree.stories, tree.clusters, tree.events, tree.topics].flatMap(nodes => [...nodes.keys()]).sort();

/** A saved topic, as a full fit would leave one. */
const seedTopic = () => withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: true });
  const directory = { relative: load.directory, path: join(root, load.directory) };
  await clients.graph.open(load.directory);
  await clients.graph.upsertNodes([{
    id: TOPIC, kind: "topic", name: "Quake recovery", state: null, created_at: NOW.toISOString(), last_report_at: null,
    retired_at: null, cold_month: null,
    props: {
      centroid: degrees(0), assign_threshold: 0.9, first_seen: "2026-12-19", keywords: [], summary: null,
      label_reason: null, named_after: [], runs_seen: 1,
    },
  }]);
  const checkpoint = await clients.graph.checkpoint(7, 24);
  const draft = await readSnapshotDraft(directory);
  await writeSnapshotDraft(directory, { ...draft, encoder: RECIPE, integrity: "valid", files: [checkpoint.file!] });
  await clients.state.publish(load.directory, load.head);
});

test("a run builds one strict tree, and a second run on the same days changes no ID", async () => {
  await seedTopic();
  await run({ facts: [facts("news-01")] });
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
  const stored = first.storyRows.find(row => row.story_id === "news-01")!.facts as Record<string, unknown>;
  expect(stored.did).toBe("say");
  expect(stored).not.toHaveProperty("evidence_sentence");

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
  const resolved = await withJob(async clients => {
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
  release.interruptUploads(name => name.startsWith("manifest-"));
  await expect(run({ stories, wrap: watch })).rejects.toThrow();
  expect((await published()).load.manifest!.snapshot_id).toBe(base);

  release.interruptUploads(() => false);
  await run({ stories, wrap: watch });
  expect(minted).toHaveLength(2);
  expect(minted[1]).toBe(minted[0]);
  expect(eventOf((await published()).tree, "news-08")).toBe(minted[0]!);

  let rival: string | null = null;
  const more = [...stories, story("news-09", "Chip plant opens", 9)];
  const result = await run({
    stories: more,
    duringFacts: async () => {
      if (rival !== null) return;
      rival = await withJob(async clients => {
        const load = await clients.state.load({ allow_empty_start: false });
        const directory = { relative: load.directory, path: join(root, load.directory) };
        const draft = await readSnapshotDraft(directory);
        await writeSnapshotDraft(directory, { ...draft, integrity: "valid" });
        return (await clients.state.publish(load.directory, load.head)).snapshot_id;
      });
    },
  });
  expect(result.manifest.base_snapshot_id).toBe(rival!);
  expect(logs).toHaveLength(1);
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

test("a job owns a store listener for a step and stops it after", async () => {
  const listeners = await listStoreListeners(repository);
  const supervision = { readiness_timeout_ms: 30_000, shutdown_timeout_ms: 10_000, forced_exit_timeout_ms: 5_000 };
  const health = await ownStoreListener(
    { root: repository, listener: listeners["store-graph"], supervision, signal: new AbortController().signal },
    async origin => (await fetch(new URL(`/api/${GRAPH_CONTRACT_VERSION}/get-store-graph-health`, origin))).json(),
  );
  expect(health).toMatchObject({ status: "ok", store_open: false });
}, 60_000);
