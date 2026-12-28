/** Mount standardized health and atomic Git persist-data routes on one Hono application. */
import { Hono } from "hono";
import {
  createChildContext,
  createRootContext,
  readTraceContext,
  writeTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import {
  PushRetrySchema,
  safe_persist_data,
  SafePersistDataCommitterSchema,
  SafePersistDataError,
  SafePersistDataInputSchema,
  SafePersistDataResultSchema,
} from "@idhazh/data-delivery";
import type { PushRetry, SafePersistDataCommitter } from "@idhazh/data-delivery";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import type { ApiReady } from "@idhazh/serve-pipeline-apis/startup";
import {
  DATA_DELIVERY_API_DATE,
  GET_DATA_DELIVERY_HEALTH_PATH,
  PERSIST_DATA_PATH,
} from "./declare-api-paths";
import {
  DataDeliveryHealthResponseSchema,
  DataDeliveryScopeSchema,
  PersistDataRequestSchema,
} from "./declare-delivery-contracts";
import {
  createDataDeliveryCompletedEvent,
  createDataDeliveryFailedEvent,
} from "./create-delivery-event";
import type { DataDeliveryEventOutput, DataDeliveryFailureCode } from "./create-delivery-event";
import type { VerifiedDeliveryBatch } from "./declare-delivery-contracts";
import type { DataDeliveryServiceConfig } from "./load-delivery-service-config";
import { verifiedOutcomeEvidence } from "./track-verified-delivery-outcome";

const VERIFIED_WRITER_FAILURE_CODES = {
  stale: "DATA_DELIVERY_STALE",
  lost: "DATA_DELIVERY_LOST",
  "push-refused": "DATA_DELIVERY_PUSH_REFUSED",
} as const;

export type DataDeliveryAppInputs = {
  identity: ApiReady;
  repositoryRoot: string;
  sourceRoot: string;
  permittedPaths: readonly string[];
  verifiedBatch?: VerifiedDeliveryBatch | undefined;
  config: DataDeliveryServiceConfig;
  committer: SafePersistDataCommitter;
  retry: PushRetry;
  signal?: AbortSignal;
  persist?: typeof safe_persist_data;
  writeEvent?: DataDeliveryEventOutput;
};

function requestContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

export function createDataDeliveryApp(input: DataDeliveryAppInputs): ApiApplication {
  const identity = ApiReadySchema.parse(input.identity);
  const { permitted_paths: permittedPaths, verified_batch: verifiedBatch } = DataDeliveryScopeSchema.parse({
    permitted_paths: input.permittedPaths,
    verified_batch: input.verifiedBatch,
  });
  const committer = SafePersistDataCommitterSchema.parse(input.committer);
  const retry = PushRetrySchema.parse(input.retry);
  const deliver = input.persist ?? safe_persist_data;
  const writeEvent: DataDeliveryEventOutput = input.writeEvent ?? writeEventLine;

  const emitFailure = (
    context: OperationMetadata,
    code: DataDeliveryFailureCode,
    status: number,
    startedAt: number,
  ) => {
    writeEvent(createDataDeliveryFailedEvent({
      context,
      code,
      status,
      duration_ms: Math.max(0, performance.now() - startedAt),
    }));
  };

  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });

  app.all(GET_DATA_DELIVERY_HEALTH_PATH, c => {
    if (c.req.method !== "GET") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "GET",
        "Cache-Control": "no-store",
      });
    }
    const payload = DataDeliveryHealthResponseSchema.parse({
      status: "ok",
      version: DATA_DELIVERY_API_DATE,
      identity,
      permitted_paths: permittedPaths,
    });
    return c.json(payload, 200, { "Cache-Control": "no-store" });
  });

  app.all(PERSIST_DATA_PATH, async c => {
    if (c.req.method !== "POST") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "POST",
        "Cache-Control": "no-store",
      });
    }
    const startedAt = performance.now();
    const context = requestContext(c.req.raw);
    const headers = { "Cache-Control": "no-store", ...writeTraceContext(context) };

    let rawBody: unknown;
    let pushes: number | undefined;
    const observePushes = verifiedBatch === undefined ? undefined : (count: number) => { pushes = count; };
    const emitPrivateOutcome = (outcome: Parameters<typeof verifiedOutcomeEvidence>[3]) => {
      if (pushes !== undefined) {
        writeEventLine(verifiedOutcomeEvidence(identity.nonce, context, pushes, outcome));
      }
    };
    try {
      rawBody = await readOperatorCommand(c.req.raw, input.config.max_request_bytes, {
        ms: input.config.body_read_timeout_ms,
        onCleanupError: () => emitFailure(context, "DATA_DELIVERY_BODY_CLEANUP_FAILED", 400, startedAt),
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        const code: DataDeliveryFailureCode = error.status === 413
          ? "DATA_DELIVERY_BODY_TOO_LARGE"
          : "DATA_DELIVERY_INVALID_REQUEST";
        emitFailure(context, code, error.status, startedAt);
        return c.json({ code, error: error.message }, error.status, headers);
      }
      if (error instanceof SyntaxError) {
        emitFailure(context, "DATA_DELIVERY_INVALID_REQUEST", 400, startedAt);
        return c.json(
          { code: "DATA_DELIVERY_INVALID_REQUEST", error: "Request body must be valid JSON" },
          400,
          headers,
        );
      }
      emitFailure(context, "DATA_DELIVERY_FAILED", 500, startedAt);
      return c.json(
        { code: "DATA_DELIVERY_FAILED", error: "Failed to read delivery request" },
        500,
        headers,
      );
    }

    const parsed = PersistDataRequestSchema.safeParse(rawBody);
    if (!parsed.success || parsed.data.message.length > input.config.max_message_chars) {
      emitFailure(context, "DATA_DELIVERY_INVALID_REQUEST", 400, startedAt);
      return c.json(
        { code: "DATA_DELIVERY_INVALID_REQUEST", error: "Delivery payload failed schema validation" },
        400,
        headers,
      );
    }

    const deliveryInput = SafePersistDataInputSchema.safeParse({
      sourceRoot: input.sourceRoot,
      files: parsed.data.files.map(file => ({
        sourcePath: file.source_path,
        targetPath: file.target_path,
      })),
      permittedPaths: [...permittedPaths],
      destination: { kind: "git", repository: input.repositoryRoot },
      committer,
      message: parsed.data.message,
      retry,
      ...(verifiedBatch === undefined ? {} : { verifiedBatch }),
    });
    if (!deliveryInput.success) {
      emitFailure(context, "DATA_DELIVERY_INVALID_REQUEST", 400, startedAt);
      return c.json(
        { code: "DATA_DELIVERY_INVALID_REQUEST", error: "Delivery files violate startup-pinned permissions" },
        400,
        headers,
      );
    }

    try {
      input.signal?.throwIfAborted();
      c.req.raw.signal.throwIfAborted();
      // Git push retries can exceed the 30-second shared idle timer; opt out once validated.
      (c.env?.beginDelivery ?? c.env?.disableIdleTimeout)?.();
      const rawResult = await deliver(deliveryInput.data, observePushes);
      const result = SafePersistDataResultSchema.parse(rawResult);
      if (result.destination !== "git") {
        throw new Error("Standardized data delivery requires a Git result");
      }
      writeEvent(createDataDeliveryCompletedEvent({
        context,
        result,
        duration_ms: Math.max(0, performance.now() - startedAt),
      }));
      emitPrivateOutcome(result);
      return c.json(result, 200, headers);
    } catch (error) {
      if (error instanceof SafePersistDataError && error.code === "integrity-refused") {
        emitFailure(context, "DATA_DELIVERY_INTEGRITY_REFUSED", 409, startedAt);
        emitPrivateOutcome("DATA_DELIVERY_INTEGRITY_REFUSED");
        return c.json(
          { code: "DATA_DELIVERY_INTEGRITY_REFUSED", error: "Data delivery refused file integrity" },
          409,
          headers,
        );
      }
      const code = verifiedBatch !== undefined && error instanceof SafePersistDataError
        && error.code !== "delivery-failed" && error.code !== "integrity-refused"
        ? VERIFIED_WRITER_FAILURE_CODES[error.code]
        : "DATA_DELIVERY_FAILED";
      emitFailure(context, code, 500, startedAt);
      emitPrivateOutcome(code);
      return c.json(
        { code: "DATA_DELIVERY_FAILED", error: "Data delivery did not complete" },
        500,
        headers,
      );
    }
  });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, { "Cache-Control": "no-store" }));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: input.config.max_request_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}
