/** Mount Top stories selection and read-only health operations on one Hono application. */
import { Hono } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { GET_TOP_STORIES_HEALTH_PATH, SELECT_TOP_STORIES_PATH } from "./declare-api-paths";
import {
  SelectTopStoriesRequestSchema,
  TOP_STORIES_ALGORITHM,
  TOP_STORIES_ALGORITHM_VERSION,
  TOP_STORIES_HEALTH_VERSION,
  TopStoriesHealthResponseSchema,
} from "./declare-selection-contracts";
import type { TopStoriesServiceConfig } from "./load-top-stories-config";
import {
  createTopStoriesCompletedEvent,
  createTopStoriesFailedEvent,
  shouldEmitTopStoriesEvent,
} from "./create-top-stories-event";
import type { TopStoriesDiagnosticEvent, TopStoriesEventOutput, TopStoriesFailureCode } from "./create-top-stories-event";
import { selectTopStories } from "./select-top-stories";

export type TopStoriesAppInputs = {
  config: TopStoriesServiceConfig;
  diagnostics?: {
    writeEvent?: TopStoriesEventOutput;
  };
};

function requestOperationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function safeValidationIssues(error: z.ZodError) {
  return error.issues.slice(0, 16).map(issue => ({
    path: issue.path.map(segment => String(segment)).join("."),
    code: issue.code,
  }));
}

export function createTopStoriesApp(input: TopStoriesAppInputs): ApiApplication {
  const { config } = input;
  const sink: TopStoriesEventOutput = input.diagnostics?.writeEvent ?? writeEventLine;
  const emitEvent = (event: TopStoriesDiagnosticEvent): void => {
    if (!shouldEmitTopStoriesEvent(config.logging.level, event)) {
      return;
    }
    const serialized = JSON.stringify(event);
    if (Buffer.byteLength(serialized, "utf8") <= config.logging.max_event_bytes) {
      sink(event);
    }
  };

  const emitFailure = (
    context: OperationMetadata,
    code: TopStoriesFailureCode,
    status: number,
    startedAt: number,
  ): void => {
    emitEvent(createTopStoriesFailedEvent({
      context,
      code,
      status,
      duration_ms: Math.max(0, performance.now() - startedAt),
    }));
  };

  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });

  app.all(GET_TOP_STORIES_HEALTH_PATH, c => {
    if (c.req.method !== "GET") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "GET",
        "Cache-Control": "no-store",
      });
    }
    const health = TopStoriesHealthResponseSchema.parse({
      version: TOP_STORIES_HEALTH_VERSION,
      status: "ok",
      algorithm: TOP_STORIES_ALGORITHM,
      algorithm_version: TOP_STORIES_ALGORITHM_VERSION,
      limits: {
        max_request_bytes: config.max_request_bytes,
        max_items: config.max_items,
        max_clusters: config.max_clusters,
        body_read_timeout_ms: config.body_read_timeout_ms,
      },
    });
    return c.json(health, 200, { "Cache-Control": "no-store" });
  });

  app.all(SELECT_TOP_STORIES_PATH, async c => {
    if (c.req.method !== "POST") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "POST",
        "Cache-Control": "no-store",
      });
    }
    const startedAt = performance.now();
    const context = requestOperationContext(c.req.raw);
    const traceHeaders = writeTraceContext(context);
    const responseHeaders = { "Cache-Control": "no-store", ...traceHeaders };

    let rawBody: unknown;
    try {
      rawBody = await readOperatorCommand(c.req.raw, config.max_request_bytes, {
        ms: config.body_read_timeout_ms,
        onCleanupError: () => emitFailure(context, "TOP_STORIES_BODY_CLEANUP_FAILED", 400, startedAt),
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        const code: TopStoriesFailureCode = error.status === 413
          ? "TOP_STORIES_BODY_TOO_LARGE"
          : "TOP_STORIES_INVALID_REQUEST";
        emitFailure(context, code, error.status, startedAt);
        return c.json({ code, error: error.message }, error.status, responseHeaders);
      }
      if (error instanceof SyntaxError) {
        emitFailure(context, "TOP_STORIES_INVALID_REQUEST", 400, startedAt);
        return c.json(
          { code: "TOP_STORIES_INVALID_REQUEST", error: "Request body must be valid JSON" },
          400,
          responseHeaders,
        );
      }
      emitFailure(context, "TOP_STORIES_SELECTION_FAILED", 500, startedAt);
      return c.json(
        { code: "TOP_STORIES_SELECTION_FAILED", error: "Top stories selection failed" },
        500,
        responseHeaders,
      );
    }

    const parsed = SelectTopStoriesRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      emitFailure(context, "TOP_STORIES_INVALID_REQUEST", 400, startedAt);
      return c.json(
        {
          code: "TOP_STORIES_INVALID_REQUEST",
          error: "Request payload failed schema validation",
          issues: safeValidationIssues(parsed.error),
        },
        400,
        responseHeaders,
      );
    }

    const request = parsed.data;
    if (request.items.length > config.max_items || request.story_clusters.length > config.max_clusters) {
      emitFailure(context, "TOP_STORIES_LIMIT_EXCEEDED", 400, startedAt);
      return c.json(
        { code: "TOP_STORIES_LIMIT_EXCEEDED", error: "Request exceeds configured item or cluster limit" },
        400,
        responseHeaders,
      );
    }

    try {
      const response = selectTopStories(request);
      emitEvent(createTopStoriesCompletedEvent({
        context,
        date: response.date,
        item_count: request.items.length,
        cluster_count: request.story_clusters.length,
        candidate_count: response.stats.candidate_count,
        selected_count: response.stats.selected_count,
        real_reason_count: response.stats.real_reason_count,
        from_yesterday_count: response.stats.from_yesterday_count,
        eligible_multi_outlet_clusters: response.stats.eligible_multi_outlet_clusters,
        selected_multi_outlet_clusters: response.stats.selected_multi_outlet_clusters,
        capped_above_cutoff_count: response.stats.capped_above_cutoff_count,
        under_leading_min: response.stats.under_leading_min,
        duration_ms: Math.max(0, performance.now() - startedAt),
      }));
      return c.json(response, 200, responseHeaders);
    } catch {
      emitFailure(context, "TOP_STORIES_SELECTION_FAILED", 500, startedAt);
      return c.json(
        { code: "TOP_STORIES_SELECTION_FAILED", error: "Top stories selection failed" },
        500,
        responseHeaders,
      );
    }
  });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, { "Cache-Control": "no-store" }));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "bounded",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}
