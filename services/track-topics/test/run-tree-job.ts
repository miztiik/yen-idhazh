/** How does a test run one topic job's tree stages against real store services in this process? */
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deriveUrlKey } from "@idhazh/common-contracts";
import { STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import { loadStateConfig } from "@idhazh/persist-state/config";
import { GRAPH_CONTRACT_VERSION, ReadGraphNeighbourhoodResultSchema } from "@idhazh/store-graph/contracts";
import { loadGraphConfig } from "@idhazh/store-graph/config";
import { READ_GRAPH_NEIGHBOURHOOD_PATH } from "@idhazh/store-graph/paths";
import { VECTOR_CONTRACT_VERSION, type EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { loadVectorConfig } from "@idhazh/store-vectors/config";
import { createReleaseStore } from "../../persist-state/src/call-release-assets";
import { createStateApp } from "../../persist-state/src/create-state-app";
import { createMemoryRelease } from "../../persist-state/test/serve-memory-release";
import { createGraphApp } from "../../store-graph/src/create-graph-app";
import { createVectorApp } from "../../store-vectors/src/create-vector-app";
import { createGraphClient } from "../src/call-graph-api";
import { createStateClient } from "../src/call-state-api";
import { createVectorClient } from "../src/call-vector-api";
import type { JoinScorer } from "../src/declare-join-scorer";
import type { PreviousTopicMap, Recipe as MapRecipe, Story } from "../src/declare-topic-contracts";
import type { TrackTopicsSettings } from "../src/declare-topic-settings";
import type { IntruderResult } from "../src/declare-tree-stage-contracts";
import type { TreeSettings } from "../src/declare-tree-settings";
import { growStoredTree, type Lifecycle } from "../src/grow-stored-tree";
import type { Growth } from "../src/grow-topic-tree";
import { readTopicTree } from "../src/map-tree-records";
import { placeStoredEvents } from "../src/place-stored-events";
import { createStoreCall } from "../src/post-store-operation";
import type { Encode } from "../src/read-tree-vectors";
import type { ClusterMembership } from "../src/resolve-cluster-membership";
import type { EventRevisionOutcome } from "../src/revise-event-tree";
import { reviseStoredEvents } from "../src/revise-stored-events";
import { reviseStoredTopics } from "../src/revise-stored-topics";
import type { TopicRevisionOutcome } from "../src/revise-topic-tree";
import { updateTreeSnapshot, type LoadedTree } from "../src/update-tree-snapshot";

export const repository = resolve(import.meta.dir, "../../..");
// Scratch stays in the checkout's ignored run folder.
const scratch = join(repository, "backend/var/topic-tree-test");
export const NOW = new Date("2026-12-24T12:00:00Z");
export const WINDOW = { from: "2026-12-20", to: "2026-12-24" };
export const TREE: TreeSettings = {
  founder_floor: 0.75, recent_members: 2, retrieval_candidates: 15, relation_floor: 0.7, edge_fanout: 3,
  scorer_enforced: true, merge_split_agreeing_runs: 2, merge_gap_days: 10, merge_name_max_events: 5,
  merge_shared_names: 1, topic_term_count: 10, topic_shared_terms: 5, intruder_min_readings: 4,
  intruder_accuracy_floor: 0.5, reversal_days: 30, change_retention_days: 7, change_months: 24,
  vector_batch_rows: 200, graph_batch_records: 1000,
  tau_median_multiple: 3, tau_prior_gaps: 3, tau_min_days: 1, tau_max_days: 30, active_enter: 1.5, active_exit: 0.5,
  dormant_below: 0.05, dormant_after_days: 15, dormant_after_taus: 3, signature_min_contributions: 2,
  signature_names: 30, signature_terms: 20, recovery_rule_names: 10, anchor_months: 12, signature_months: 24,
  second_topic_name_share: 1,
  view_days: 30, view_top_topics: 30, view_events_per_topic: 10, view_cluster_days: 3, view_day_clusters: 60,
  view_row_reports: 30, view_thread_clusters: 30,
};

export const story = (id: string, title: string, hour: number, summary = `${title}.`): Story => ({
  story_id: id, date: "2026-12-20", published_at: `2026-12-20T${String(hour).padStart(2, "0")}:00:00Z`,
  source_id: id, source_name: "Wire", title, summary, url: `https://example.test/${id}`, same_story_as: null,
  ran_earlier: [],
});

export function membership(
  stories: readonly Story[], placed: Record<string, string>, merged: Record<string, string> = {},
): ClusterMembership {
  const known = stories.filter(row => placed[row.story_id] !== undefined);
  return {
    clusterOf: new Map(known.map(row => [deriveUrlKey(row.url), placed[row.story_id]!])),
    acceptedAt: new Map(known.map(row => [deriveUrlKey(row.url), new Date(row.published_at!).toISOString()])),
    mergedInto: new Map(Object.entries(merged)),
  };
}

/** A fresh root and release, shared by every job a test starts, as jobs share GitHub. */
export async function openTreeHarness() {
  const [stateConfig, vectorConfig, graphConfig] = await Promise.all([
    loadStateConfig(repository), loadVectorConfig(repository), loadGraphConfig(repository),
  ]);
  const root = join(scratch, randomUUID());
  await mkdir(root, { recursive: true });
  const release = createMemoryRelease("owner/repo");

  function startJob(now: Date) {
    const state = createStateApp({
      config: stateConfig, root, writeEvent: () => {},
      store: createReleaseStore({
        token: "test-token", repository: "owner/repo", tag: stateConfig.release_tag,
        committer: { name: "tester", email: "tester@example.invalid" }, fetch: release.fetch,
      }),
    });
    const vectors = createVectorApp({ config: vectorConfig, root, now: () => now, writeEvent: () => {} });
    const graph = createGraphApp({ config: graphConfig, root, now: () => now, writeEvent: () => {} });
    const call = (service: string, version: string, app: { fetch: (request: Request) => Response | Promise<Response> }) =>
      createStoreCall({
        service, origin: "http://127.0.0.1", version, maxResponseBytes: 64_000_000,
        signal: new AbortController().signal, send: async request => app.fetch(request),
      });
    const graphCall = call("store-graph", GRAPH_CONTRACT_VERSION, graph);
    return {
      clients: {
        state: createStateClient(call("persist-state", STATE_CONTRACT_VERSION, state)),
        vectors: createVectorClient(call("store-vectors", VECTOR_CONTRACT_VERSION, vectors), TREE.vector_batch_rows),
        graph: createGraphClient(graphCall, { batchRecords: TREE.graph_batch_records, readRecords: 1000 }),
        /** The active edges reaching out of one node, stubs and all. */
        linksFrom: async (id: string) => (await graphCall(READ_GRAPH_NEIGHBOURHOOD_PATH,
          { id, edge_kinds: ["member_of", "follows"], depth: 1, direction: "out", limit: 100 },
          ReadGraphNeighbourhoodResultSchema)).edges,
      },
      close: async () => {
        await vectors.close();
        await graph.close();
        await state.close();
      },
    };
  }

  async function withJob<Result>(work: (clients: ReturnType<typeof startJob>["clients"]) => Promise<Result>, now = NOW) {
    const job = startJob(now);
    try {
      return await work(job.clients);
    } finally {
      await job.close();
    }
  }

  return { root, release, withJob, close: () => rm(root, { recursive: true, force: true }) };
}
export type TreeHarness = Awaited<ReturnType<typeof openTreeHarness>>;
export type Clients = Parameters<Parameters<TreeHarness["withJob"]>[0]>[0];

export type TreeJobInput<View> = {
  stories: Story[];
  placed: Record<string, string>;
  /** Clusters the service merged, each to its survivor. */
  merged?: Record<string, string>;
  recipe: EncoderRecipe;
  encode: Encode;
  settings: TrackTopicsSettings;
  scorer?: JoinScorer;
  /** When the job runs, and the window it reads. */
  now?: Date;
  window?: { from: string; to: string };
  /** Runs after the snapshot is loaded and before the tree grows. */
  beforeLink?: () => Promise<void>;
  wrap?: (clients: Clients) => Clients;
  log?: (message: string) => void;
  view?: (clients: Clients, loaded: LoadedTree & { recipe_changed: boolean }) => Promise<View>;
  /** Runs the merge and split passes as one workflow run of this id, as the nightly job does. */
  revise?: string;
  /** With `revise`, the pairs of events the judge confirmed. */
  confirmed?: readonly (readonly [string, string])[];
  /** With `revise`, the topic pass runs too, keeping the saved topics. */
  topics?: { intruder: IntruderResult[] };
  /** Published days a run may read again beside its own window's. */
  published?: readonly Story[];
};

/** One job run, its stages called in-process as the track-topics API calls them. */
export function runTreeJob<View = null>(harness: TreeHarness, input: TreeJobInput<View>) {
  const { stories, recipe, encode, settings, now = NOW, window = WINDOW } = input;
  return harness.withJob(async held => {
    const clients = (input.wrap ?? (value => value))(held);
    const grown: Growth[] = [];
    const retired: Lifecycle[] = [];
    let revised: EventRevisionOutcome | null = null;
    let revisedTopics: TopicRevisionOutcome | null = null;
    const readDays = async (days: readonly string[]) =>
      [...input.published ?? [], ...stories].filter(row => days.includes(row.date));
    const reviseStages = input.revise === undefined ? {} : {
      reviseEvents: async (loaded: LoadedTree) => {
        revised = await reviseStoredEvents({
          clients, window, runId: input.revise!,
          settings: {
            events: settings.events, tree: settings.tree, labelReuseOverlap: settings.cadence.label_reuse_overlap,
            vectorizer: settings.topics.vectorizer,
          },
          scorer: input.scorer ?? null,
          readDays, encode, prefixes: { event: recipe.event_prefix, topic: recipe.topic_prefix },
          baseSnapshotId: loaded.base_snapshot_id, now: now.toISOString(), confirmedMerges: input.confirmed ?? [],
        });
      },
      ...input.topics === undefined ? {} : {
        reviseTopics: async (loaded: LoadedTree & { recipe_changed: boolean }) => {
          const saved = { recipe: recipe, topics: [{}], refit_due: false } as unknown as PreviousTopicMap;
          revisedTopics = await reviseStoredTopics({
            clients, window, runId: input.revise!, settings, intruder: input.topics!.intruder, mode: "update",
            previous: saved, recipeChanged: loaded.recipe_changed, recipe: recipe as unknown as MapRecipe,
            baseSnapshotId: loaded.base_snapshot_id, now: now.toISOString(), signal: new AbortController().signal,
          });
        },
      },
    };
    const result = await updateTreeSnapshot({
      root: harness.root, window, storyDays: [...new Set(stories.map(row => row.date))], now,
      settings, allowEmptyStart: true, clients,
      stages: {
        ...reviseStages,
        link: async loaded => {
          await input.beforeLink?.();
          const { growth, recipeChanged, lifecycle } = await growStoredTree({
            directory: loaded.directory, storedRecipe: loaded.stored_recipe, recipe, clients, stories,
            membership: membership(stories, input.placed, input.merged), encode,
            readDays,
            windowFrom: window.from,
            settings: {
              events: settings.events, tree: settings.tree, labelReuseOverlap: settings.cadence.label_reuse_overlap,
              vectorizer: settings.topics.vectorizer, scorer: input.scorer ?? null,
            },
            baseSnapshotId: loaded.base_snapshot_id, now: now.toISOString(),
          });
          grown.push(growth);
          retired.push(lifecycle);
          return { recipe, recipe_changed: recipeChanged, unresolved_count: growth.unresolved };
        },
        place: loaded => placeStoredEvents({
          clients, window, recipeChanged: loaded.recipe_changed, ruleVersion: "topics-test",
          baseSnapshotId: loaded.base_snapshot_id, now: now.toISOString(),
        }),
        view: async loaded => input.view === undefined ? null : input.view(clients, loaded),
      },
      log: input.log ?? (() => {}),
    });
    return {
      ...result, growth: grown.at(-1)!, lifecycle: retired.at(-1)!,
      revised: revised as EventRevisionOutcome | null, revisedTopics: revisedTopics as TopicRevisionOutcome | null,
    };
  }, now);
}

/** The published tree and its vector rows, as the next job would load them. */
export const readPublished = (harness: TreeHarness, recipe: EncoderRecipe, now = NOW) => harness.withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: false });
  await clients.graph.open(load.directory);
  const tree = await readTopicTree(clients.graph);
  const opened = await clients.vectors.open(load.directory, recipe);
  const eventRows = await clients.vectors.read("events", [...tree.events.keys()]);
  const storyRows = await clients.vectors.read("stories", [...tree.stories.keys()]);
  return { load, tree, opened, eventRows, storyRows };
}, now);

export const eventOf = (tree: Awaited<ReturnType<typeof readPublished>>["tree"], storyId: string) =>
  tree.clusters.get(tree.stories.get(storyId)!.cluster_id)!.event_id;
