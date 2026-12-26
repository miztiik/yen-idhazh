/** Which job-local routes build topic maps, name topics, digest events, score maps and replay event linking? */
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { buildTopicMap } from "./build-topic-map";
import { createTrackTopicsEvent, type TrackTopicsEvent, type TrackTopicsEventData } from "./create-topic-event";
import {
  BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema, describeTrackTopicsRoutes, DIGEST_EVENT_PATH,
  DigestEventRequestSchema, DigestEventResponseSchema, HEALTH_PATH, LABEL_TOPIC_PATH, LabelTopicRequestSchema,
  LabelTopicResponseSchema, SCHEMA_PATH, SCORE_TOPIC_MAP_PATH, ScoreTopicMapRequestSchema, TopicMapSchema,
  TRACK_TOPICS_VERSION, TrackTopicsHealthSchema, TrackTopicsRefusalSchema, WRITE_BRIEFING_PATH,
  WriteBriefingRequestSchema, WriteBriefingResponseSchema, LINK_STORY_SETS_PATH, LinkStorySetsRequestSchema,
  type GenerationRecipe, type TrackTopicsRefusal,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { digestStoryEvent } from "./digest-story-event";
import type { StoryEncoder } from "./encode-story-texts";
import type { Generate } from "./generate-text";
import { labelStoryTopic } from "./label-story-topic";
import { linkStorySets } from "./link-story-sets";
import type { Score } from "./score-faithfulness";
import { scoreTopicMap } from "./score-topic-map";
import { writeBriefing } from "./write-briefing";

export type TopicAppInputs = {
  root: string;
  directory: string;
  modelDirectory: string;
  settings: TrackTopicsSettings;
  prompts: { label: string; digest: string; briefing: string };
  encoder: StoryEncoder | null;
  generate: Generate | null;
  generation: GenerationRecipe | null;
  score: Score | null;
  writeEvent?: (event: TrackTopicsEvent) => void;
};

type Operation = TrackTopicsEventData["operation"];
type Outcome<T> = { body: T; items: number };

class CapabilityUnavailable extends Error {}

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
  app.get(SCHEMA_PATH, c => c.json(describeTrackTopicsRoutes(), 200, headers));

  route(BUILD_TOPIC_MAP_PATH, "build-topic-map", BuildTopicMapRequestSchema, async (request, context, signal) => {
    const map = await buildTopicMap({
      request, root: input.root, directory: join(input.root, input.directory),
      modelDirectory: join(input.root, input.modelDirectory), settings,
      encoder: need(input.encoder), operation: context, signal,
      onStage: time => writeEvent(createTrackTopicsEvent("track_topics_stage_completed", context, {
        operation: "build-topic-map", stage: time.stage, duration_ms: time.duration_ms, items: time.items, code: null,
      })),
    });
    return { body: map, items: request.stories.length };
  });

  route(LABEL_TOPIC_PATH, "label-topic", LabelTopicRequestSchema, async (request, _context, signal) => {
    const label = await labelStoryTopic({
      request, settings: settings.labels, system: input.prompts.label, generate: need(input.generate), signal,
    });
    return { body: LabelTopicResponseSchema.parse({ version: TRACK_TOPICS_VERSION, ...label }), items: 1 };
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
      map: request.map, settings, encoder: need(input.encoder), operation: context, signal,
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
