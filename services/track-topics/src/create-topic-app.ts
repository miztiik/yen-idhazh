/** Which job-local routes build topic maps, name topics, digest and explain events, score maps and replay event linking? */
import { Hono } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { buildTopicMap } from "./build-topic-map";
import { createTrackTopicsEvent, type TrackTopicsEvent, type TrackTopicsEventData } from "./create-topic-event";
import type { AppliedSettings } from "./decide-tree-trial";
import {
  BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema, describeTrackTopicsRoutes, DIGEST_EVENT_PATH,
  DigestEventRequestSchema, DigestEventResponseSchema, EXPLAIN_EVENT_PATH, ExplainEventRequestSchema,
  ExplainEventResponseSchema, HEALTH_PATH, SCHEMA_PATH, SCORE_TOPIC_MAP_PATH,
  ScoreTopicMapRequestSchema, SUGGEST_TOPIC_NAMES_PATH, SuggestTopicNamesRequestSchema, SuggestTopicNamesResponseSchema,
  TopicMapSchema, TRACK_TOPICS_VERSION, TrackTopicsHealthSchema, TrackTopicsRefusalSchema, WRITE_BRIEFING_PATH,
  WriteBriefingRequestSchema, WriteBriefingResponseSchema, LINK_STORY_SETS_PATH, LinkStorySetsRequestSchema,
  type GenerationRecipe, type Story, type TrackTopicsRefusal,
} from "./declare-topic-contracts";
import {
  ASSIGN_EVENT_TOPICS_PATH, AssignEventTopicsRequestSchema, AssignEventTopicsResponseSchema, describeTreeStageRoutes,
  LINK_STORY_EVENTS_PATH, LinkStoryEventsRequestSchema, LinkStoryEventsResponseSchema, PLACE_NEW_STORIES_PATH,
  PlaceNewStoriesResponseSchema, REVISE_EVENT_TREE_PATH, REVISE_TOPIC_TREE_PATH, ReviseEventTreeRequestSchema,
  ReviseEventTreeResponseSchema, ReviseTopicTreeRequestSchema, ReviseTopicTreeResponseSchema,
  type LinkStoryEventsRequest,
} from "./declare-tree-stage-contracts";
import {
  describeHotRoutes, RANK_HOT_TOPICS_PATH, RankHotTopicsRequestSchema, RankHotTopicsResponseSchema,
} from "./declare-hot-contracts";
import { digestStoryEvent } from "./digest-story-event";
import { digestTreeSetting } from "./digest-tree-setting";
import { describeLinkDecisions, describeNewRelations } from "./describe-link-decisions";
import type { StoryEncoder } from "./encode-story-texts";
import { explainEvent } from "./explain-event";
import type { Generate } from "./generate-text";
import { growStoredTree } from "./grow-stored-tree";
import { linkStorySets } from "./link-story-sets";
import { readTopicTree } from "./map-tree-records";
import type { MeasureTargets } from "./measure-topic-quality";
import { nameMapRecipe } from "./name-map-recipe";
import { nameTopicRule } from "./name-topic-rule";
import { nameVectorRecipe, sameRecipe } from "./name-vector-recipe";
import type { StoreAccess } from "./open-store-clients";
import { placeNewStories } from "./place-new-stories";
import { placeStoredEvents } from "./place-stored-events";
import { rankHotTopics } from "./rank-hot-topics";
import { requireVectors } from "./require-vectors";
import { decodeMembership } from "./resolve-cluster-membership";
import { reviseStoredEvents } from "./revise-stored-events";
import { reviseStoredTopics } from "./revise-stored-topics";
import type { Score } from "./score-faithfulness";
import { scoreTopicMap } from "./score-topic-map";
import { suggestTopicName } from "./suggest-topic-names";
import { writeBriefing } from "./write-briefing";

/** What the tree stages need besides the encoder: the job's stores and the published days, read by name. */
export type TreeStageInputs = StoreAccess & { readDays: (days: readonly string[]) => Promise<readonly Story[]> };

export type TopicAppInputs = {
  settings: AppliedSettings;
  targets: MeasureTargets;
  prompts: { label: string; digest: string; briefing: string; explain: string };
  encoder: StoryEncoder | null;
  generate: Generate | null;
  generation: GenerationRecipe | null;
  score: Score | null;
  tree?: TreeStageInputs | null;
  writeEvent?: (event: TrackTopicsEvent) => void;
};

type Operation = TrackTopicsEventData["operation"];
type Outcome<T> = { body: T; items: number };

class CapabilityUnavailable extends Error {}

/** The failure event names this code. */
class RecipeChanged extends Error {
  readonly code = "RECIPE_CHANGED";
}

function requestContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function need<T>(value: T | null): T {
  if (value === null) throw new CapabilityUnavailable();
  return value;
}

export function createTopicApp(input: TopicAppInputs): ApiApplication {
  const { settings } = input;
  const writeEvent = input.writeEvent ?? writeEventLine;
  const cancellation = new AbortController();
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const headers = { "Cache-Control": "no-store" };
  const refuse = (code: TrackTopicsRefusal["code"]) => TrackTopicsRefusalSchema.parse({ version: TRACK_TOPICS_VERSION, code });

  const route = <Schema extends z.ZodType, Result>(
    path: string,
    operation: Operation,
    schema: Schema,
    run: (request: z.infer<Schema>, context: OperationMetadata, signal: AbortSignal) => Promise<Outcome<Result>>,
  ) => app.post(path, async c => {
    c.env.disableIdleTimeout?.();
    const started = performance.now();
    const context = requestContext(c.req.raw);
    const trace = { ...headers, ...writeTraceContext(context) };
    const finish = (type: TrackTopicsEvent["type"], items: number, code: string | null) =>
      writeEvent(createTrackTopicsEvent(type, context, {
        operation, stage: null, duration_ms: Math.max(0, performance.now() - started), items, code,
      }));
    let raw: unknown;
    try {
      raw = await readOperatorCommand(c.req.raw, settings.limits.max_body_bytes, {
        ms: settings.limits.body_read_timeout_ms, onCleanupError: () => {},
      });
    } catch (error) {
      if (!(error instanceof CommandBodyError || error instanceof SyntaxError)) throw error;
      const tooLarge = error instanceof CommandBodyError && error.status === 413;
      finish("track_topics_operation_failed", 0, tooLarge ? "BODY_TOO_LARGE" : "INVALID_REQUEST");
      return c.json(refuse(tooLarge ? "BODY_TOO_LARGE" : "INVALID_REQUEST"), tooLarge ? 413 : 400, trace);
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      finish("track_topics_operation_failed", 0, "INVALID_REQUEST");
      return c.json(refuse("INVALID_REQUEST"), 400, trace);
    }
    try {
      const signal = AbortSignal.any([c.req.raw.signal, cancellation.signal]);
      const outcome = await run(parsed.data as z.infer<Schema>, context, signal);
      finish("track_topics_operation_completed", outcome.items, null);
      return c.json(outcome.body as object, 200, trace);
    } catch (error) {
      if (error instanceof CapabilityUnavailable) {
        finish("track_topics_operation_failed", 0, "CAPABILITY_UNAVAILABLE");
        return c.json(refuse("CAPABILITY_UNAVAILABLE"), 503, trace);
      }
      // The event carries a code, never a message: a message could quote story text.
      const code = (error as { code?: unknown }).code;
      finish("track_topics_operation_failed", 0,
        (typeof code === "string" ? code : error instanceof Error ? error.name : "UNKNOWN").slice(0, 64));
      return c.json(refuse("OPERATION_FAILED"), 500, trace);
    }
  });

  app.get(HEALTH_PATH, c => c.json(TrackTopicsHealthSchema.parse({
    version: TRACK_TOPICS_VERSION,
    status: "ok",
    capabilities: {
      embedding: input.encoder !== null, generation: input.generate !== null, faithfulness: input.score !== null,
    },
    generation: input.generation,
  }), 200, headers));
  app.get(SCHEMA_PATH, c => {
    const described = describeTrackTopicsRoutes();
    const stages = describeTreeStageRoutes();
    const hot = describeHotRoutes();
    return c.json({
      ...described,
      paths: { ...described.paths, ...stages.paths, ...hot.paths },
      components: { schemas: { ...described.components.schemas, ...stages.schemas, ...hot.schemas } },
    }, 200, headers);
  });

  const linkStories = async (request: LinkStoryEventsRequest, context: OperationMetadata, signal: AbortSignal) => {
    const encoder = need(input.encoder);
    const tree = need(input.tree ?? null);
    const recipe = nameVectorRecipe(settings.encoder, encoder.identity, tree.precision);
    const { recipeChanged, growth, tree: grown, relations, lifecycle } = await growStoredTree({
      directory: request.directory,
      storedRecipe: request.stored_recipe,
      recipe,
      clients: tree.clients(signal),
      stories: request.stories,
      membership: decodeMembership(request.membership),
      facts: request.facts,
      encode: texts => encoder.encode(texts, context, signal),
      readDays: tree.readDays,
      windowFrom: request.window.from,
      settings: {
        events: settings.events, tree: settings.tree, labelReuseOverlap: settings.cadence.label_reuse_overlap,
        vectorizer: settings.topics.vectorizer, scorer: settings.scorer ?? null, factNames: settings.fact_names ?? null,
      },
      baseSnapshotId: request.base_snapshot_id,
      now: new Date().toISOString(),
    });
    const joined = growth.decisions.filter(decision => decision.joined).length;
    const response = LinkStoryEventsResponseSchema.parse({
      version: TRACK_TOPICS_VERSION,
      recipe,
      recipe_changed: recipeChanged,
      unresolved_count: growth.unresolved,
      facts_taken: growth.factsTaken,
      joined_clusters: joined,
      new_events: growth.decisions.length - joined,
      recovered_events: lifecycle.recovered,
      retired_events: lifecycle.signed + lifecycle.forgotten,
      changes: growth.changes.changes().length + relations.changes.length,
      decisions: describeLinkDecisions(grown, growth.decisions),
      relations: describeNewRelations(grown, relations.linked),
    });
    return { response, changedEventIds: [...growth.run.changed.keys()] };
  };

  route(LINK_STORY_EVENTS_PATH, "link-story-events", LinkStoryEventsRequestSchema, async (request, context, signal) =>
    ({ body: (await linkStories(request, context, signal)).response, items: request.stories.length }));

  route(ASSIGN_EVENT_TOPICS_PATH, "assign-event-topics", AssignEventTopicsRequestSchema, async (request, _context, signal) => {
    const { placed, unplaced } = await placeStoredEvents({
      clients: need(input.tree ?? null).clients(signal),
      window: request.window,
      recipeChanged: request.recipe_changed,
      ruleVersion: nameTopicRule(settings.topics),
      baseSnapshotId: request.base_snapshot_id,
      now: new Date().toISOString(),
    });
    return {
      body: AssignEventTopicsResponseSchema.parse({ version: TRACK_TOPICS_VERSION, placed, unplaced }),
      items: placed + unplaced,
    };
  });

  route(PLACE_NEW_STORIES_PATH, "place-new-stories", LinkStoryEventsRequestSchema, async (request, context, signal) => {
    const encoder = need(input.encoder);
    const tree = need(input.tree ?? null);
    const recipe = nameVectorRecipe(settings.encoder, encoder.identity, tree.precision);
    // A new recipe embeds the whole tree again and needs a fit, which this short run never does.
    if (request.stored_recipe !== null && !sameRecipe(request.stored_recipe, recipe)) throw new RecipeChanged();
    const { response: linked, changedEventIds } = await linkStories(request, context, signal);
    const placed = await placeNewStories({
      clients: tree.clients(signal),
      window: request.window,
      recipeChanged: linked.recipe_changed,
      ruleVersion: nameTopicRule(settings.topics),
      baseSnapshotId: request.base_snapshot_id,
      now: new Date().toISOString(),
      newClusterIds: linked.decisions.map(decision => decision.cluster_id),
      changedEventIds,
      rule: settings.tree,
    });
    return {
      body: PlaceNewStoriesResponseSchema.parse({
        ...linked, ...placed,
        setting_digest: digestTreeSetting(nameMapRecipe(settings, encoder.identity), settings),
      }),
      items: request.stories.length,
    };
  });

  route(RANK_HOT_TOPICS_PATH, "rank-hot-topics", RankHotTopicsRequestSchema, async (request, _context, signal) => {
    const tree = await readTopicTree(need(input.tree ?? null).clients(signal).graph);
    const ranking = rankHotTopics({
      tree, stories: request.stories, to: request.window.to, countedAt: new Date(request.counted_at), settings,
      hotTopics: new Set(request.hot_topics), refusedNames: request.refused_names,
    });
    return {
      body: RankHotTopicsResponseSchema.parse({ version: TRACK_TOPICS_VERSION, ...ranking }),
      items: ranking.entries.length,
    };
  });

  route(REVISE_EVENT_TREE_PATH, "revise-event-tree", ReviseEventTreeRequestSchema, async (request, context, signal) => {
    const encoder = need(input.encoder);
    const tree = need(input.tree ?? null);
    const recipe = nameVectorRecipe(settings.encoder, encoder.identity, tree.precision);
    const outcome = await reviseStoredEvents({
      clients: tree.clients(signal),
      window: request.window,
      runId: request.run_id,
      settings: {
        events: settings.events, tree: settings.tree, labelReuseOverlap: settings.cadence.label_reuse_overlap,
        vectorizer: settings.topics.vectorizer,
      },
      scorer: settings.scorer ?? null,
      readDays: tree.readDays,
      encode: texts => encoder.encode(texts, context, signal),
      prefixes: { event: recipe.event_prefix, topic: recipe.topic_prefix },
      baseSnapshotId: request.base_snapshot_id,
      now: new Date().toISOString(),
      confirmedMerges: request.confirmed_merges,
    });
    return {
      body: ReviseEventTreeResponseSchema.parse({
        version: TRACK_TOPICS_VERSION,
        checked_events: outcome.checked,
        proposed_merges: outcome.proposed.merges,
        proposed_splits: outcome.proposed.splits,
        held_splits: outcome.held,
        revisions: outcome.revisions,
        merge_questions: outcome.questions,
      }),
      items: outcome.checked,
    };
  });

  route(REVISE_TOPIC_TREE_PATH, "revise-topic-tree", ReviseTopicTreeRequestSchema, async (request, _context, signal) => {
    const outcome = await reviseStoredTopics({
      clients: need(input.tree ?? null).clients(signal),
      window: request.window,
      runId: request.run_id,
      settings,
      intruder: request.intruder_results,
      mode: request.mode,
      previous: request.previous,
      recipeChanged: request.recipe_changed,
      recipe: nameMapRecipe(settings, need(input.encoder).identity),
      baseSnapshotId: request.base_snapshot_id,
      now: new Date().toISOString(),
      signal,
    });
    return {
      body: ReviseTopicTreeResponseSchema.parse({
        version: TRACK_TOPICS_VERSION,
        fit_due: outcome === null,
        checked_topics: outcome?.checked ?? 0,
        proposed_merges: outcome?.proposed.merges ?? 0,
        proposed_splits: outcome?.proposed.splits ?? 0,
        merged_topics: outcome?.merged ?? 0,
        new_topics: outcome?.created ?? 0,
        renamed_topic_ids: outcome?.renamed ?? [],
      }),
      items: outcome?.checked ?? 0,
    };
  });

  route(BUILD_TOPIC_MAP_PATH, "build-topic-map", BuildTopicMapRequestSchema, async (request, context, signal) => {
    const encoder = need(input.encoder);
    const tree = need(input.tree ?? null);
    const map = await buildTopicMap({
      window: request.window,
      stories: request.stories,
      mode: request.mode,
      previous: request.previous,
      recipeChanged: request.recipe_changed,
      baseSnapshotId: request.base_snapshot_id,
      recipe: nameMapRecipe(settings, encoder.identity),
      settings,
      targets: input.targets,
      clients: tree.clients(signal),
      embed: texts => requireVectors(
        encoder, texts.map(text => settings.encoder.topic_prefix + text), context, signal,
      ),
      signal,
      now: new Date().toISOString(),
      onStage: time => writeEvent(createTrackTopicsEvent("track_topics_stage_completed", context, {
        operation: "build-topic-map", stage: time.stage, duration_ms: time.duration_ms, items: time.items, code: null,
      })),
    });
    return { body: map, items: request.stories.length };
  });

  route(SUGGEST_TOPIC_NAMES_PATH, "suggest-topic-names", SuggestTopicNamesRequestSchema, async (request, _context, signal) => {
    const name = await suggestTopicName({
      request, settings: settings.labels, system: input.prompts.label, generate: need(input.generate), signal,
    });
    return { body: SuggestTopicNamesResponseSchema.parse({ version: TRACK_TOPICS_VERSION, ...name }), items: 1 };
  });

  route(DIGEST_EVENT_PATH, "digest-event", DigestEventRequestSchema, async (request, _context, signal) => {
    const digest = await digestStoryEvent({
      reports: request.reports, settings: settings.digests, system: input.prompts.digest,
      generate: need(input.generate), score: input.score, signal,
    });
    return {
      body: DigestEventResponseSchema.parse({ version: TRACK_TOPICS_VERSION, digest }),
      items: request.reports.length,
    };
  });

  route(EXPLAIN_EVENT_PATH, "explain-event", ExplainEventRequestSchema, async (request, _context, signal) => {
    const explanation = await explainEvent({
      reports: request.reports, settings: settings.explanations, system: input.prompts.explain,
      // The model is needed only once two reports differ, so a single report is answered without one.
      generate: prompt => need(input.generate)(prompt), score: input.score, signal,
    });
    return {
      body: ExplainEventResponseSchema.parse({ version: TRACK_TOPICS_VERSION, explanation }),
      items: request.reports.length,
    };
  });

  route(WRITE_BRIEFING_PATH, "write-briefing", WriteBriefingRequestSchema, async (request, _context, signal) => {
    const briefing = await writeBriefing({
      request, settings: settings.briefing, system: input.prompts.briefing, generate: need(input.generate),
      score: input.score, signal,
    });
    return {
      body: WriteBriefingResponseSchema.parse({ version: TRACK_TOPICS_VERSION, briefing }),
      items: request.events.length,
    };
  });

  route(SCORE_TOPIC_MAP_PATH, "score-topic-map", ScoreTopicMapRequestSchema, async (request, context, signal) => {
    const map = await scoreTopicMap({
      map: request.map, settings, targets: input.targets, encoder: need(input.encoder), operation: context, signal,
    });
    return { body: TopicMapSchema.parse(map), items: map.topics.length };
  });

  route(LINK_STORY_SETS_PATH, "link-story-sets", LinkStorySetsRequestSchema, async (request, context, signal) => {
    const linked = await linkStorySets({
      request, settings, encoder: need(input.encoder), operation: context, signal,
    });
    return { body: linked, items: request.sets.length };
  });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, headers));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: settings.limits.max_body_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings ?? {}),
    close: async () => cancellation.abort(new Error("The topic service stopped")),
  };
}
