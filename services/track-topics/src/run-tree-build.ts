/** How does one topic job grow the stored tree, map its window and publish both? */
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createStateClient } from "./call-state-api";
import { callTopicApi } from "./call-topic-api";
import { forgetRenamedTopics } from "./carry-tree-names";
import {
  BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema, TopicMapSchema, TRACK_TOPICS_VERSION,
  type BuildTopicMapRequest, type PreviousTopicMap, type Story, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { StoryRowSchema } from "./declare-tree-records";
import type { ViewFacts } from "./declare-view-facts";
import { loadQualitySettings } from "./declare-quality-settings";
import {
  ASSIGN_EVENT_TOPICS_PATH, AssignEventTopicsRequestSchema, AssignEventTopicsResponseSchema, LINK_STORY_EVENTS_PATH,
  LinkStoryEventsRequestSchema, LinkStoryEventsResponseSchema, REVISE_EVENT_TREE_PATH, REVISE_TOPIC_TREE_PATH,
  ReviseEventTreeRequestSchema, ReviseEventTreeResponseSchema, ReviseTopicTreeRequestSchema,
  ReviseTopicTreeResponseSchema, type TreeRevision,
} from "./declare-tree-stage-contracts";
import { createStoryEncoder } from "./encode-story-texts";
import type { TreeDecisions } from "./hold-tree-decisions";
import { keepReplayVectors, REPLAY_FILE } from "./keep-replay-vectors";
import type { KeptStoryFacts } from "./keep-story-facts";
import { linkWithFacts, openFactGatherer } from "./link-with-story-facts";
import { nameVectorRecipe } from "./name-vector-recipe";
import { readStoreAccess } from "./open-store-clients";
import { listStoreListeners, ownStoreListener, type StoreService } from "./own-store-listener";
import { createStoreCall } from "./post-store-operation";
import { readIntruderResults } from "./read-intruder-results";
import { readClusterObservations } from "./read-story-clusters";
import { readConfirmedMerges } from "./read-confirmed-merges";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { readViewFacts } from "./read-view-facts";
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

/** Runs `work` while the three stores listen, and stops them after it. */
export async function withStores<Result>(
  build: Pick<TreeBuild, "root" | "signal">,
  work: (origins: Record<StoreService, string>, signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const { root, signal } = build;
  const [listeners, server] = await Promise.all([listStoreListeners(root), loadHonoSettings(root, "track-topics")]);
  const owned = (service: StoreService) => ({ root, listener: listeners[service], supervision: server.supervision });
  return ownStoreListener({ ...owned("persist-state"), signal }, (state, stateSignal) =>
    ownStoreListener({ ...owned("store-vectors"), signal: stateSignal }, (vectors, vectorSignal) =>
      ownStoreListener({ ...owned("store-graph"), signal: vectorSignal }, (graph, graphSignal) =>
        work({ "persist-state": state, "store-vectors": vectors, "store-graph": graph }, graphSignal))));
}

export async function runTreeBuild(
  build: TreeBuild,
): Promise<{
  map: TopicMap; decisions: TreeDecisions; revisions: TreeRevision[]; facts: ViewFacts | null;
  replayFacts: KeptStoryFacts[];
}> {
  const { root, settings, stories, to, days } = build;
  const dates = windowDates(to, days);
  const window = { from: dates[0]!, to };
  const now = new Date();
  const membership = encodeMembership(resolveClusterMembership(await readClusterObservations(root, window)));
  const [quality, access, gatherFacts] = await Promise.all([
    loadQualitySettings(root), readStoreAccess(root, settings),
    openFactGatherer({
      root, out: build.out, signal: build.signal, repository: process.env.GITHUB_REPOSITORY, log: build.log,
    }),
  ]);
  let decisions: TreeDecisions = { joins: [], links: [] };
  let lifecycle = { recovered: 0, retired: 0 };
  let revisions: TreeRevision[] = [];
  let renamedTopics: ReadonlySet<string> = new Set();
  let replayFacts: KeptStoryFacts[] = [];

  return withStores(build, (origins, storeSignal) => superviseTopicTask({
    root, directory: `${build.out}/server`, runId: build.runId, attempt: build.attempt,
    encoderBinding: build.encoderBinding, signal: storeSignal,
    request: async (topics, signal) => {
      const post = <T>(path: string, body: unknown, schema: Parameters<typeof callTopicApi<T>>[3]) =>
        callTopicApi(topics, path, body, schema, settings.limits.max_response_bytes, signal);
      const stages: TreeStages<TopicMap> = {
        link: async loaded => {
          const linked = await linkWithFacts({
            gather: gatherFacts, loaded, stories, now, log: build.log,
            link: facts => post(LINK_STORY_EVENTS_PATH, LinkStoryEventsRequestSchema.parse({
              version: TRACK_TOPICS_VERSION, directory: loaded.directory, base_snapshot_id: loaded.base_snapshot_id,
              stored_recipe: loaded.stored_recipe, window, stories, membership, facts,
            }), LinkStoryEventsResponseSchema),
          });
          decisions = { joins: linked.decisions, links: linked.relations };
          lifecycle = { recovered: linked.recovered_events, retired: linked.retired_events };
          build.log(JSON.stringify({ joined: linked.joined_clusters, new_events: linked.new_events,
            changes: linked.changes, unresolved: linked.unresolved_count, recipe_changed: linked.recipe_changed,
            recovered: linked.recovered_events, retired: linked.retired_events }));
          return linked;
        },
        reviseEvents: async loaded => {
          const revised = await post(REVISE_EVENT_TREE_PATH, ReviseEventTreeRequestSchema.parse({
            version: TRACK_TOPICS_VERSION, base_snapshot_id: loaded.base_snapshot_id, window, run_id: build.runId,
            confirmed_merges: await readConfirmedMerges(root, now.toISOString().slice(0, 10)),
          }), ReviseEventTreeResponseSchema);
          revisions = [...revised.revisions, ...revised.merge_questions];
          const { checked_events, proposed_merges, proposed_splits, held_splits } = revised;
          build.log(JSON.stringify({ checked_events, proposed_merges, proposed_splits, held_splits,
            event_merges: revisions.filter(one => one.kind === "merge").length,
            event_splits: revisions.filter(one => one.kind === "split").length,
            merge_questions: revised.merge_questions.length }));
        },
        place: async loaded => post(ASSIGN_EVENT_TOPICS_PATH, AssignEventTopicsRequestSchema.parse({
          version: TRACK_TOPICS_VERSION, base_snapshot_id: loaded.base_snapshot_id, window,
          recipe_changed: loaded.recipe_changed,
        }), AssignEventTopicsResponseSchema),
        reviseTopics: async loaded => {
          const revised = await post(REVISE_TOPIC_TREE_PATH, ReviseTopicTreeRequestSchema.parse({
            version: TRACK_TOPICS_VERSION, base_snapshot_id: loaded.base_snapshot_id, window, run_id: build.runId,
            mode: build.mode, previous: build.previous, recipe_changed: loaded.recipe_changed,
            intruder_results: await readIntruderResults(root, now.toISOString().slice(0, 10)),
          }), ReviseTopicTreeResponseSchema);
          renamedTopics = new Set(revised.renamed_topic_ids);
          const { fit_due, checked_topics, proposed_merges, proposed_splits, merged_topics, new_topics } = revised;
          build.log(JSON.stringify({ fit_due, checked_topics, proposed_merges, proposed_splits, merged_topics,
            new_topics, renamed_topics: renamedTopics.size }));
        },
        view: loaded => post(BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema.parse({
          version: TRACK_TOPICS_VERSION, window, stories, mode: build.mode,
          previous: forgetRenamedTopics(build.previous, renamedTopics),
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
          const rows = await clients.vectors.read("stories", frozen.map(story => story.story_id));
          const { facts, ...kept } = await keepReplayVectors({
            directory: join(root, loaded.directory), stories: frozen,
            recipe: nameVectorRecipe(settings.encoder, encoder.identity, access.precision),
            encoder: {
              encode: texts => encoder.encode(texts, operation, signal),
              remember: encoder.remember,
            },
            facts: rows.flatMap(row => StoryRowSchema.parse(row).facts ?? []),
          });
          replayFacts = facts;
          build.log(JSON.stringify({ replay_vectors: { ...kept, facts: facts.length } }));
          return { files: [REPLAY_FILE], removed: [] };
        },
      };
      const clients = access.clients(signal);
      const run = await updateTreeSnapshot({
        root, window, storyDays: [...new Set(stories.map(story => story.date))],
        settings, allowEmptyStart: build.allowEmptyStart, now,
        clients: {
          ...clients,
          state: createStateClient(createStoreCall({
            service: "persist-state", origin: origins["persist-state"], version: STATE_CONTRACT_VERSION,
            maxResponseBytes: settings.limits.max_response_bytes, signal,
          })),
        },
        stages, log: build.log,
      });
      build.log(`Published snapshot ${run.manifest.snapshot_id}`);
      const facts = await readViewFacts({
        graph: clients.graph, vectors: clients.vectors, window, now, settings: settings.tree, lifecycle,
      }).catch((error: unknown) => {
        signal.throwIfAborted();
        // Only the error's name: a message could quote a story.
        writeLogLine(`::warning title=Topic view::The tree was not read for the view (${error instanceof Error ? error.name : "unknown"})`);
        return null;
      });
      return { map: run.view, decisions, revisions, facts, replayFacts };
    },
  }));
}
