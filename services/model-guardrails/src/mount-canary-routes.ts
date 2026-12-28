/** Route the two planted-canary operations on the guardrails listener, leaving their work to their own modules. */
import type { Hono } from "hono";
import type { z } from "zod";
import { createCloudEvent, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { GET_CANARIES_PATH, PERSIST_CANARY_RESULTS_PATH } from "./api-paths";
import {
  CANARIES_PICKED_EVENT,
  CANARY_RESULTS_PERSISTED_EVENT,
  CANARY_ROUTE_FAILED_EVENT,
  CanariesPickedEventDataSchema,
  CanaryResultsPersistedEventDataSchema,
  CanaryRouteErrorSchema,
  CanaryRouteFailedEventDataSchema,
  GetCanariesRequestSchema,
  PersistCanaryResultsRequestSchema,
} from "./declare-canary-routes";
import type { CanaryRouteErrorCode } from "./declare-canary-routes";
import type { ResolvedCanaryResultsScope } from "./declare-canary-results-scope";
import { MODEL_GUARDRAILS_EVENT_SOURCE } from "./declare-event-source";
import { BODY_READ_TIMEOUT_MS, MAX_REQUEST_BYTES } from "./declare-request-limits";
import { executeGetCanaries } from "./get-canaries";
import type { LoadedGuardrailsConfig } from "./load-canaries";
import { CanaryAddressUnavailable } from "./load-canary-manifest";
import type { ActiveModelRuntime } from "./load-model-runtime";
import { executePersistCanaryResults, UnknownCanaryError } from "./persist-canary-results";
import { requestOperationContext } from "./read-request-context";
import { PlannerEvidenceUnreadable } from "./read-planner-rejections";

type CanaryRoutesInput = {
  config: LoadedGuardrailsConfig;
  stateRoot: string;
  readStateRoots?: readonly string[];
  runtime?: ActiveModelRuntime;
  now?: () => Date;
  canaryResults?: ResolvedCanaryResultsScope;
};

// Records carry ids and counts only: never a page, a summary or a path from the caller.
function recordEvent<Data>(type: string, context: OperationMetadata, schema: z.ZodType<Data>, data: unknown): void {
  const event = createCloudEvent({
    source: MODEL_GUARDRAILS_EVENT_SOURCE, type, context, data, parseData: value => schema.parse(value),
  });
  writeEventLine(event);
}

export function mountCanaryRoutes(app: Hono<{ Bindings: ApiBindings }>, input: CanaryRoutesInput): void {
  const refuse = (
    context: OperationMetadata, route: "get-canaries" | "persist-canary-results",
    status: 400 | 405 | 500, code: CanaryRouteErrorCode, error: string, allow?: string,
  ) => {
    recordEvent(CANARY_ROUTE_FAILED_EVENT, context, CanaryRouteFailedEventDataSchema, { route, code });
    return Response.json(CanaryRouteErrorSchema.parse({ code, error }), {
      status,
      headers: { "Cache-Control": "no-store", ...writeTraceContext(context), ...(allow === undefined ? {} : { Allow: allow }) },
    });
  };

  app.all(GET_CANARIES_PATH, async c => {
    const context = requestOperationContext(c.req.raw);
    const route = "get-canaries";
    if (c.req.method !== "GET") return refuse(context, route, 405, "METHOD_NOT_ALLOWED", "Method not allowed", "GET");
    const params = new URL(c.req.url).searchParams;
    const request = [...params.keys()].every(key => key === "run_id") && params.getAll("run_id").length === 1
      ? GetCanariesRequestSchema.safeParse({ run_id: params.get("run_id") })
      : undefined;
    if (request?.success !== true) {
      return refuse(context, route, 400, "INVALID_REQUEST", "get-canaries takes exactly one valid run_id query parameter");
    }
    try {
      const { response, ledgerComplete } = await executeGetCanaries({
        request: request.data, config: input.config, readRoots: input.readStateRoots ?? [input.stateRoot],
      });
      recordEvent(CANARIES_PICKED_EVENT, context, CanariesPickedEventDataSchema, {
        run_id: response.run_id,
        picks: response.picks.map(pick => pick.canary_id),
        coverage: response.coverage,
        ledger_complete: ledgerComplete,
      });
      return c.json(response, 200, { "Cache-Control": "no-store", ...writeTraceContext(context) });
    } catch (error) {
      if (error instanceof CanaryAddressUnavailable) {
        return refuse(context, route, 500, "CANARY_ADDRESS_UNAVAILABLE", "Planted canary pages have no public address");
      }
      return refuse(context, route, 500, "GET_CANARIES_FAILED", "Canary selection failed");
    }
  });

  const { canaryResults } = input;
  if (canaryResults === undefined) return;
  app.all(PERSIST_CANARY_RESULTS_PATH, async c => {
    const context = requestOperationContext(c.req.raw);
    const route = "persist-canary-results";
    if (c.req.method !== "POST") return refuse(context, route, 405, "METHOD_NOT_ALLOWED", "Method not allowed", "POST");
    let body: unknown;
    try {
      body = await readOperatorCommand(c.req.raw, MAX_REQUEST_BYTES, { ms: BODY_READ_TIMEOUT_MS, onCleanupError: () => {} });
    } catch (error) {
      if (error instanceof CommandBodyError || error instanceof SyntaxError) {
        return refuse(context, route, 400, "INVALID_REQUEST", "Request body must be a bounded JSON object");
      }
      return refuse(context, route, 500, "PERSIST_CANARY_RESULTS_FAILED", "Failed to read request body");
    }
    const request = PersistCanaryResultsRequestSchema.safeParse(body);
    if (!request.success) return refuse(context, route, 400, "INVALID_REQUEST", "Request failed schema validation");
    try {
      const response = await executePersistCanaryResults({
        request: request.data,
        config: input.config,
        scope: canaryResults,
        stateRoot: input.stateRoot,
        ...(input.runtime === undefined ? {} : { runtime: input.runtime }),
        ...(input.now === undefined ? {} : { now: input.now }),
      });
      recordEvent(CANARY_RESULTS_PERSISTED_EVENT, context, CanaryResultsPersistedEventDataSchema, {
        run_id: response.run_id, status: response.status, outcomes: response.outcomes, files: response.files.length,
      });
      return c.json(response, 200, { "Cache-Control": "no-store", ...writeTraceContext(context) });
    } catch (error) {
      if (error instanceof UnknownCanaryError) {
        return refuse(context, route, 400, "UNKNOWN_CANARY", "A picked canary is not in the manifest");
      }
      if (error instanceof CanaryAddressUnavailable) {
        return refuse(context, route, 500, "CANARY_ADDRESS_UNAVAILABLE", "Planted canary pages have no public address");
      }
      if (error instanceof PlannerEvidenceUnreadable) {
        return refuse(context, route, 500, "PERSIST_CANARY_RESULTS_FAILED", "The planner's rejection files are unreadable");
      }
      return refuse(context, route, 500, "PERSIST_CANARY_RESULTS_FAILED", "Persisting canary results failed");
    }
  });
}
