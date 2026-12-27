/** How does one topic job grow the stored tree, map its window and publish both? */
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { callFactArtifacts } from "./call-fact-artifacts";
import { createStateClient } from "./call-state-api";
import { callTopicApi } from "./call-topic-api";
import { keepStoredFacts } from "./declare-stored-facts";
import {
  BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema, TopicMapSchema, TRACK_TOPICS_VERSION,
  type BuildTopicMapRequest, type PreviousTopicMap, type Story, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { loadQualitySettings } from "./declare-quality-settings";
import {
  ASSIGN_EVENT_TOPICS_PATH, AssignEventTopicsRequestSchema, AssignEventTopicsResponseSchema, LINK_STORY_EVENTS_PATH,
  LinkStoryEventsRequestSchema, LinkStoryEventsResponseSchema,
} from "./declare-tree-stage-contracts";
import { createStoryEncoder } from "./encode-story-texts";
import type { TreeDecisions } from "./hold-tree-decisions";
import { keepReplayVectors, REPLAY_FILE } from "./keep-replay-vectors";
import { nameVectorRecipe } from "./name-vector-recipe";
import { readStoreAccess } from "./open-store-clients";
import { listStoreListeners, ownStoreListener, type StoreService } from "./own-store-listener";
import { createStoreCall } from "./post-store-operation";
import { readClusterObservations } from "./read-story-clusters";
import { readStoryFacts, type FoldedFacts } from "./read-story-facts";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { encodeMembership, resolveClusterMembership } from "./resolve-cluster-membership";
import { superviseTopicTask } from "./supervise-topic-task";
import { updateTreeSnapshot, type TreeStages } from "./update-tree-snapshot";

const DAY_MS = 86_400_000;

export type TreeBuild = {
  root: string;
  /** Where the run keeps its files, relative to the repository. */
  out: string;
  to: string;
  days: number;
  mode: BuildTopicMapRequest["mode"];
  previous: PreviousTopicMap | null;
  stories: readonly Story[];
  settings: TrackTopicsSettings;
  encoderBinding: string;
  allowEmptyStart: boolean;
  runId: string;
  attempt: number;
  signal: AbortSignal;
  log: (message: string) => void;
};

/** Without a token, such as on a laptop, stories take their names from their own text. */
function factsReader(build: TreeBuild): (consumed: readonly number[]) => Promise<FoldedFacts> {
  const { GITHUB_REPOSITORY: repository, GH_TOKEN: token } = process.env;
  const { facts } = build.settings.tree;
  return async consumed => {
    if (!repository || !token) {
      build.log("No repository token, so no story facts are read");
      return { facts: new Map(), consumed: [...consumed] };
    }
    return readStoryFacts({
      source: callFactArtifacts({ repository, branch: facts.branch }), consumed,
      directory: join(build.root, build.out, "story-facts"),
      since: new Date(Date.parse(`${build.to}T00:00:00Z`) - facts.lookback_days * DAY_MS).toISOString(),
      signal: build.signal, log: build.log,
    });
  };
}

/** Runs `work` while the three stores listen, and stops them after it. */
async function withStores<Result>(
  build: TreeBuild, work: (origins: Record<StoreService, string>, signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const { root, signal } = build;
  const [listeners, server] = await Promise.all([listStoreListeners(root), loadHonoSettings(root, "track-topics")]);
  const owned = (service: StoreService) => ({ root, listener: listeners[service], supervision: server.supervision });
  return ownStoreListener({ ...owned("persist-state"), signal }, (state, stateSignal) =>
    ownStoreListener({ ...owned("store-vectors"), signal: stateSignal }, (vectors, vectorSignal) =>
      ownStoreListener({ ...owned("store-graph"), signal: vectorSignal }, (graph, graphSignal) =>
        work({ "persist-state": state, "store-vectors": vectors, "store-graph": graph }, graphSignal))));
}

export async function runTreeBuild(build: TreeBuild): Promise<{ map: TopicMap; decisions: TreeDecisions }> {
  const { root, settings, stories, to, days } = build;
  const dates = windowDates(to, days);
  const window = { from: dates[0]!, to };
  const membership = encodeMembership(resolveClusterMembership(await readClusterObservations(root, window)));
  const [quality, access] = await Promise.all([loadQualitySettings(root), readStoreAccess(root, settings)]);
  let decisions: TreeDecisions = { joins: [], links: [] };

  return withStores(build, (origins, storeSignal) => superviseTopicTask({
    root, directory: `${build.out}/server`, runId: build.runId, attempt: build.attempt,
    encoderBinding: build.encoderBinding, signal: storeSignal,
    request: async (topics, signal) => {
      const post = <T>(path: string, body: unknown, schema: Parameters<typeof callTopicApi<T>>[3]) =>
        callTopicApi(topics, path, body, schema, settings.limits.max_response_bytes, signal);
      const stages: TreeStages<TopicMap> = {
        link: async loaded => {
          const linked = await post(LINK_STORY_EVENTS_PATH, LinkStoryEventsRequestSchema.parse({
            version: TRACK_TOPICS_VERSION, directory: loaded.directory, base_snapshot_id: loaded.base_snapshot_id,
            stored_recipe: loaded.stored_recipe, window, stories, membership,
            facts: loaded.facts.map(keepStoredFacts),
          }), LinkStoryEventsResponseSchema);
          decisions = { joins: linked.decisions, links: linked.relations };
          build.log(JSON.stringify({ joined: linked.joined_clusters, new_events: linked.new_events,
            changes: linked.changes, unresolved: linked.unresolved_count, recipe_changed: linked.recipe_changed }));
          return linked;
        },
        place: async loaded => post(ASSIGN_EVENT_TOPICS_PATH, AssignEventTopicsRequestSchema.parse({
          version: TRACK_TOPICS_VERSION, base_snapshot_id: loaded.base_snapshot_id, window,
          recipe_changed: loaded.recipe_changed,
        }), AssignEventTopicsResponseSchema),
        view: loaded => post(BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema.parse({
          version: TRACK_TOPICS_VERSION, window, stories, mode: build.mode, previous: build.previous,
          base_snapshot_id: loaded.base_snapshot_id, recipe_changed: loaded.recipe_changed,
        }), TopicMapSchema),
        keep: async loaded => {
          if (quality.judged === null) return { files: [], removed: [REPLAY_FILE] };
          const windows = [quality.judged.tune, quality.judged.holdout].flatMap(held =>
            windowDates(held.to, (Date.parse(held.to) - Date.parse(held.from)) / DAY_MS + 1));
          const frozen = await readPublishedStories(root, settings.published_root, windows);
          if (frozen.length === 0) return { files: [], removed: [REPLAY_FILE] };
          const encoder = await createStoryEncoder({
            root, settings, bindingFile: join(root, build.encoderBinding), signal,
          });
          const operation = createRootContext();
          const kept = await keepReplayVectors({
            directory: join(root, loaded.directory), stories: frozen,
            recipe: nameVectorRecipe(settings.encoder, encoder.identity, access.precision),
            encoder: {
              encode: texts => encoder.encode(texts, operation, signal),
              remember: encoder.remember,
            },
          });
          build.log(JSON.stringify({ replay_vectors: kept }));
          return { files: [REPLAY_FILE], removed: [] };
        },
      };
      const run = await updateTreeSnapshot({
        root, window, storyDays: [...new Set(stories.map(story => story.date))], readFacts: factsReader(build),
        settings, allowEmptyStart: build.allowEmptyStart,
        clients: {
          state: createStateClient(createStoreCall({
            service: "persist-state", origin: origins["persist-state"], version: STATE_CONTRACT_VERSION,
            maxResponseBytes: settings.limits.max_response_bytes, signal,
          })),
          ...access.clients(signal),
        },
        stages, log: build.log,
      });
      build.log(`Published snapshot ${run.manifest.snapshot_id}`);
      return { map: run.view, decisions };
    },
  }));
}
