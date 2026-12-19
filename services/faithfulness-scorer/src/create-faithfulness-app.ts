/** Route faithfulness window and document requests across one verified model session. */
import { createChildContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { EVALUATE_VERSION, SCORE_PATH, ScoreRequest, ScoreResult, VERSION } from "./declare-faithfulness-api";
import {
  describeFaithfulnessSchemas,
  EVALUATE_FAITHFULNESS_PATH,
  FAITHFULNESS_HEALTH_PATH,
  FAITHFULNESS_SCHEMA_PATH,
  FaithfulnessHealthSchema,
  FaithfulnessRefusalSchema,
} from "./declare-faithfulness-evaluation";
import type {
  FaithfulnessModelIdentity,
  FaithfulnessRefusalCode,
} from "./declare-faithfulness-evaluation";
import { handleEvaluateFaithfulness } from "./evaluate-faithfulness";
import { checkFaithfulnessCaller } from "./guard-faithfulness-request";
import type { FaithfulnessModel } from "./load-faithfulness-model";
import type { FaithfulnessSettings } from "./load-faithfulness-settings";
import { createFaithfulnessSession } from "./run-faithfulness-session";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

// Keep Bun's transport ceiling above the configured JSON limit so oversized requests receive JSON refusals.
const LISTENER_MAX_BODY_BYTES = 16 * 1024 * 1024;

export interface CreateFaithfulnessAppInput {
  model: FaithfulnessModel;
  lease: string;
  host: string | (() => string);
  context: OperationMetadata;
  settings: FaithfulnessSettings;
  modelIdentity: FaithfulnessModelIdentity;
  serviceInstanceId: string;
  pid: number;
}

export function createFaithfulnessApp(input: CreateFaithfulnessAppInput): ApiApplication {
  const { settings, modelIdentity, serviceInstanceId, pid } = input;
  const resolveHost = typeof input.host === "function" ? input.host : () => input.host as string;
  const execution = settings.execution;
  const lease = Buffer.from(input.lease, "ascii");
  const session = createFaithfulnessSession(input.model, {
    capacity: settings.queue.capacity,
    waitTimeoutMs: settings.queue.wait_timeout_ms,
  });

  function jsonResponse(
    body: unknown,
    status: number,
    operation: OperationMetadata,
    extraHeaders?: Record<string, string>,
  ) {
    return Response.json(body, {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...writeTraceContext(operation),
        ...extraHeaders,
      },
    });
  }

  function refuse20261217(
    code: FaithfulnessRefusalCode,
    status: number,
    operation: OperationMetadata,
    extraHeaders?: Record<string, string>,
  ) {
    writeFaithfulnessEvent(
      "faithfulness-scorer.request",
      operation,
      { outcome: "refused", code },
      EVALUATE_VERSION,
    );
    return jsonResponse(
      FaithfulnessRefusalSchema.parse({ version: EVALUATE_VERSION, status: "refused", code }),
      status,
      operation,
      extraHeaders,
    );
  }

  return {
    maxRequestBodyBytes: Math.max(execution.max_request_bytes * 2, LISTENER_MAX_BODY_BYTES),
    idleTimeoutMode: "per_request_opt_out",
    async fetch(request, bindings) {
      const operation = createChildContext(readTraceContext({
        traceparent: request.headers.get("traceparent") ?? undefined,
        tracestate: request.headers.get("tracestate") ?? undefined,
      }) ?? input.context);
      const pathname = new URL(request.url).pathname;

      if (pathname === SCORE_PATH) {
        function error20261216(code: string, status: number, admitted = false) {
          writeFaithfulnessEvent("faithfulness-scorer.request", operation, {
            outcome: status === 500 ? "failed" : "refused", code,
          });
          return Response.json({ code }, {
            status, headers: { "Cache-Control": "no-store", ...(admitted ? writeTraceContext(operation) : {}) },
          });
        }
        if (request.method !== "POST") {
          return error20261216("FAITHFULNESS_ROUTE_NOT_FOUND", 404);
        }
        if (checkFaithfulnessCaller(request, resolveHost(), lease) !== null) {
          return error20261216("FAITHFULNESS_FORBIDDEN", 403);
        }
        const turn = session.tryClaimImmediate();
        if (turn === null) return error20261216("FAITHFULNESS_BUSY", 503);
        try {
          let body: unknown;
          try {
            body = await readOperatorCommand(request, execution.max_request_bytes, {
              ms: execution.request_timeout_ms,
              onCleanupError: () => writeFaithfulnessEvent("faithfulness-scorer.request", operation, {
                outcome: "failed", code: "INPUT_CLOSE_FAILED",
              }),
            });
          } catch (failure) {
            if (failure instanceof CommandBodyError) return error20261216(failure.reason, failure.status, true);
            if (failure instanceof SyntaxError) return error20261216("INVALID_REQUEST", 400, true);
            throw failure;
          }
          const parsed = ScoreRequest.safeParse(body);
          if (!parsed.success) return error20261216("INVALID_REQUEST", 400, true);
          if (request.signal.aborted || session.status !== "ready") {
            return error20261216("FAITHFULNESS_BUSY", 503, true);
          }
          bindings?.disableIdleTimeout?.();
          let result;
          try {
            result = ScoreResult.parse({
              version: VERSION,
              score: await turn.scoreWindow(parsed.data.source_text, parsed.data.summary_text),
            });
          } catch {
            session.markFailed();
            return error20261216("FAITHFULNESS_INFERENCE_FAILED", 500, true);
          }
          writeFaithfulnessEvent("faithfulness-scorer.request", operation, { outcome: "completed" });
          return Response.json(result, {
            headers: { "Cache-Control": "no-store", ...writeTraceContext(operation) },
          });
        } finally {
          turn.release();
        }
      }

      if (pathname === EVALUATE_FAITHFULNESS_PATH) {
        const callerRefusal = checkFaithfulnessCaller(request, resolveHost(), lease);
        if (callerRefusal === null && request.method !== "POST") {
          return refuse20261217("METHOD_NOT_ALLOWED", 405, operation, { Allow: "POST" });
        }
        return handleEvaluateFaithfulness({
          request,
          operation,
          session,
          settings,
          modelIdentity,
          serviceInstanceId,
          pid,
          callerRefusal,
          disableIdleTimeout: bindings?.disableIdleTimeout,
        });
      }

      if (pathname === FAITHFULNESS_HEALTH_PATH) {
        const callerRefusal = checkFaithfulnessCaller(request, resolveHost(), lease);
        if (callerRefusal !== null) return refuse20261217(callerRefusal, 403, operation);
        if (request.method !== "GET") {
          return refuse20261217("METHOD_NOT_ALLOWED", 405, operation, { Allow: "GET" });
        }
        const status = session.status;
        const health = FaithfulnessHealthSchema.parse({
          version: EVALUATE_VERSION,
          service_instance_id: serviceInstanceId,
          status,
          pid,
          model: status === "ready" ? modelIdentity : null,
          queue_depth: session.queueDepth,
          queue_capacity: session.queueCapacity,
          failure_code: session.failureCode,
        });
        return jsonResponse(health, status === "ready" ? 200 : 503, operation);
      }

      if (pathname === FAITHFULNESS_SCHEMA_PATH) {
        const callerRefusal = checkFaithfulnessCaller(request, resolveHost(), lease);
        if (callerRefusal !== null) return refuse20261217(callerRefusal, 403, operation);
        if (request.method !== "GET") {
          return refuse20261217("METHOD_NOT_ALLOWED", 405, operation, { Allow: "GET" });
        }
        return jsonResponse(describeFaithfulnessSchemas(), 200, operation);
      }

      writeFaithfulnessEvent("faithfulness-scorer.request", operation, {
        outcome: "refused", code: "FAITHFULNESS_ROUTE_NOT_FOUND",
      });
      return Response.json(
        { code: "FAITHFULNESS_ROUTE_NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    },
    close: () => session.close(),
  };
}
