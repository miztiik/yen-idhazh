/** How does one placement run take the window's new stories into the published tree, without fitting or naming? */
import type { SnapshotManifest } from "@idhazh/persist-state/contracts";
import { STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import type { z } from "zod";
import { createStateClient } from "./call-state-api";
import { callTopicApi } from "./call-topic-api";
import { TRACK_TOPICS_VERSION, type Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import {
  RANK_HOT_TOPICS_PATH, RankHotTopicsRequestSchema, RankHotTopicsResponseSchema, type RankHotTopicsResponse,
} from "./declare-hot-contracts";
import {
  LinkStoryEventsRequestSchema, PLACE_NEW_STORIES_PATH, PlaceNewStoriesResponseSchema,
  type MembershipPayload, type PlaceNewStoriesResponse,
} from "./declare-tree-stage-contracts";
import { readStoreAccess } from "./open-store-clients";
import { linkWithFacts, openFactGatherer, type FactGatherer } from "./link-with-story-facts";
import { createStoreCall } from "./post-store-operation";
import { windowDates } from "./read-published-stories";
import { readClusterObservations } from "./read-story-clusters";
import { encodeMembership, resolveClusterMembership } from "./resolve-cluster-membership";
import { withStores } from "./run-tree-build";
import { superviseTopicTask } from "./supervise-topic-task";
import { updateTreeSnapshot, type TreeRunInput } from "./update-tree-snapshot";

export type PlacementInput = {
  root: string;
  window: { from: string; to: string };
  stories: readonly Story[];
  membership: MembershipPayload;
  settings: Pick<TrackTopicsSettings, "events" | "tree">;
  /** Set only by a named workflow input: without it a run with no usable snapshot fails. */
  allowEmptyStart: boolean;
  now: Date;
  clients: TreeRunInput<unknown>["clients"];
  post: <T>(path: string, body: unknown, schema: z.ZodType<T>) => Promise<T>;
  /** Reads the digest runs' story facts; none leaves headline and summary names alone. */
  gatherFacts?: FactGatherer | null;
  log: (message: string) => void;
  /** What ranking the grown tree's hot topics reads beside it; a run without it ranks nothing. */
  ranking?: { countedAt: Date; hotTopics: readonly string[]; refusedNames: readonly string[] };
};

export type PublishedPlacement = {
  manifest: SnapshotManifest;
  placement: PlaceNewStoriesResponse;
  ranked: RankHotTopicsResponse | null;
};

/** Loads the newest snapshot, places the window's new stories in it and publishes the next one. */
export async function publishPlacement(input: PlacementInput): Promise<PublishedPlacement> {
  const { window, stories, membership, ranking } = input;
  let placement: PlaceNewStoriesResponse | undefined;
  let ranked: RankHotTopicsResponse | null = null;
  const run = await updateTreeSnapshot({
    root: input.root, window, storyDays: [...new Set(stories.map(story => story.date))],
    settings: input.settings, allowEmptyStart: input.allowEmptyStart, now: input.now, clients: input.clients,
    log: input.log,
    stages: {
      link: async loaded => {
        const linked = await linkWithFacts({
          gather: input.gatherFacts ?? null, loaded, stories, now: input.now, log: input.log,
          link: facts => input.post(PLACE_NEW_STORIES_PATH, LinkStoryEventsRequestSchema.parse({
            version: TRACK_TOPICS_VERSION, directory: loaded.directory, base_snapshot_id: loaded.base_snapshot_id,
            stored_recipe: loaded.stored_recipe, window, stories, membership, facts,
          }), PlaceNewStoriesResponseSchema),
        });
        placement = linked;
        const { joined_clusters, new_events, placed, unplaced, topic_coverage, changes, unresolved_count } = linked;
        input.log(JSON.stringify({ joined: joined_clusters, new_events, placed, unplaced, topic_coverage, changes,
          unresolved: unresolved_count, recovered: linked.recovered_events, retired: linked.retired_events }));
        return linked;
      },
      // The same request placed the events.
      place: async () => {},
      view: async () => {
        // A run published first by another is grown again, so a ranking of the older tree is not kept.
        ranked = null;
        if (ranking !== undefined) {
          // The pill only decorates the home page, so a ranking that fails leaves the last list and publishes anyway.
          try {
            ranked = await input.post(RANK_HOT_TOPICS_PATH, RankHotTopicsRequestSchema.parse({
              version: TRACK_TOPICS_VERSION, window, stories, counted_at: ranking.countedAt.toISOString(),
              hot_topics: ranking.hotTopics, refused_names: ranking.refusedNames,
            }), RankHotTopicsResponseSchema);
          } catch (error) {
            input.log(`::warning title=Hot topics::The ranking failed (${error instanceof Error ? error.name : "unknown"})`);
          }
        }
        return placement!;
      },
    },
  });
  return { manifest: run.manifest, placement: run.view, ranked };
}

export type PlacementRun = {
  root: string;
  /** Where the run keeps its files, relative to the repository. */
  out: string;
  to: string;
  days: number;
  stories: readonly Story[];
  settings: TrackTopicsSettings;
  encoderBinding: string;
  allowEmptyStart: boolean;
  runId: string;
  attempt: number;
  signal: AbortSignal;
  log: (message: string) => void;
  ranking?: PlacementInput["ranking"];
};

/** Starts the job's stores and its topic service, which holds only the encoder, and publishes one placement. */
export async function runTreePlacement(run: PlacementRun): Promise<PublishedPlacement> {
  const { root, settings, stories } = run;
  const window = { from: windowDates(run.to, run.days)[0]!, to: run.to };
  const membership = encodeMembership(resolveClusterMembership(await readClusterObservations(root, window)));
  const access = await readStoreAccess(root, settings);
  const gatherFacts = await openFactGatherer({
    root, out: run.out, signal: run.signal, repository: process.env.GITHUB_REPOSITORY, log: run.log,
  });

  return withStores(run, (origins, storeSignal) => superviseTopicTask({
    root, directory: `${run.out}/server`, runId: run.runId, attempt: run.attempt,
    encoderBinding: run.encoderBinding, signal: storeSignal,
    request: (topics, signal) => publishPlacement({
      root, window, stories, membership, settings, allowEmptyStart: run.allowEmptyStart, now: new Date(), log: run.log,
      ...run.ranking === undefined ? {} : { ranking: run.ranking },
      gatherFacts,
      post: (path, body, schema) =>
        callTopicApi(topics, path, body, schema, settings.limits.max_response_bytes, signal),
      clients: {
        ...access.clients(signal),
        state: createStateClient(createStoreCall({
          service: "persist-state", origin: origins["persist-state"], version: STATE_CONTRACT_VERSION,
          maxResponseBytes: settings.limits.max_response_bytes, signal,
        })),
      },
    }),
  }));
}
