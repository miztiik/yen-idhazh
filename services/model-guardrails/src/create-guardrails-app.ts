/** Mount model-guardrails canary execution and health routes on one Hono application. */
import { Hono } from "hono";
import {
  CANARY_RUN_VERSION,
  createChildContext,
  createRootContext,
  readTraceContext,
  writeTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import {
  GET_MODEL_GUARDRAILS_HEALTH_PATH,
  JUDGE_MODEL_CANARIES_PATH,
  RUN_MODEL_CANARIES_PATH,
} from "./api-paths";
import { executeJudgeCanaries, JudgeCanariesRequestSchema } from "./judge-canaries";
import type { LoadedGuardrailsConfig } from "./load-canaries";
import type { ActiveModelRuntime, ModelTransport } from "./load-model-runtime";
import { executeModelCanaries, RunCanariesRequestSchema } from "./run-canaries";

const MAX_REQUEST_BYTES = 65_536;
const BODY_READ_TIMEOUT_MS = 5_000;

export type GuardrailsAppInputs = {
  config: LoadedGuardrailsConfig;
  stateRoot: string;
  readStateRoots?: readonly string[];
  runtime?: ActiveModelRuntime;
  judgeRuntime?: ActiveModelRuntime;
  transport?: ModelTransport;
  now?: () => Date;
};

function requestOperationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

export function createGuardrailsApp(input: GuardrailsAppInputs): ApiApplication {
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });

  app.all(GET_MODEL_GUARDRAILS_HEALTH_PATH, c => {
    if (c.req.method !== "GET") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "GET",
        "Cache-Control": "no-store",
      });
    }
    return c.json({
      status: "ok",
      version: CANARY_RUN_VERSION,
      canary_set_version: input.config.canaries.version,
      canary_count: input.config.canaries.canaries.length,
      ledger_status: input.config.canaryRunsRegistration.lifecycle_status,
    }, 200, { "Cache-Control": "no-store" });
  });

  app.all(RUN_MODEL_CANARIES_PATH, async c => {
    if (c.req.method !== "POST") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "POST",
        "Cache-Control": "no-store",
      });
    }
    const context = requestOperationContext(c.req.raw);
    const headers = { "Cache-Control": "no-store", ...writeTraceContext(context) };
    let rawBody: unknown;
    try {
      rawBody = await readOperatorCommand(c.req.raw, MAX_REQUEST_BYTES, {
        ms: BODY_READ_TIMEOUT_MS,
        onCleanupError: () => {},
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        return c.json({ code: "INVALID_REQUEST", error: error.message }, error.status, headers);
      }
      if (error instanceof SyntaxError) {
        return c.json({ code: "INVALID_REQUEST", error: "Request body must be valid JSON" }, 400, headers);
      }
      return c.json({ code: "RUN_CANARIES_FAILED", error: "Failed to read request body" }, 500, headers);
    }

    const parsed = RunCanariesRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { code: "INVALID_REQUEST", error: "Request payload failed schema validation" },
        400,
        headers,
      );
    }

    try {
      // Model canary batches can run for minutes; opt out of the shared 30-second idle timer.
      c.env?.disableIdleTimeout?.();
      const result = await executeModelCanaries({
        request: parsed.data,
        config: input.config,
        stateRoot: input.stateRoot,
        ...(input.readStateRoots === undefined ? {} : { readStateRoots: input.readStateRoots }),
        ...(input.runtime === undefined ? {} : { runtime: input.runtime }),
        ...(input.transport === undefined ? {} : { transport: input.transport }),
        ...(input.now === undefined ? {} : { now: input.now }),
        signal: c.req.raw.signal,
      });
      return c.json(result, 200, headers);
    } catch {
      return c.json({ code: "RUN_CANARIES_FAILED", error: "Model canary execution failed" }, 500, headers);
    }
  });

  app.all(JUDGE_MODEL_CANARIES_PATH, async c => {
    if (c.req.method !== "POST") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "POST",
        "Cache-Control": "no-store",
      });
    }
    const context = requestOperationContext(c.req.raw);
    const headers = { "Cache-Control": "no-store", ...writeTraceContext(context) };
    let rawBody: unknown;
    try {
      rawBody = await readOperatorCommand(c.req.raw, MAX_REQUEST_BYTES, {
        ms: BODY_READ_TIMEOUT_MS,
        onCleanupError: () => {},
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        return c.json({ code: "INVALID_REQUEST", error: error.message }, error.status, headers);
      }
      if (error instanceof SyntaxError) {
        return c.json({ code: "INVALID_REQUEST", error: "Request body must be valid JSON" }, 400, headers);
      }
      return c.json({ code: "JUDGE_CANARIES_FAILED", error: "Failed to read request body" }, 500, headers);
    }

    const parsed = JudgeCanariesRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { code: "INVALID_REQUEST", error: "Judge request failed schema validation" },
        400,
        headers,
      );
    }

    try {
      // Judge batches can run for minutes; opt out of the shared 30-second idle timer.
      c.env?.disableIdleTimeout?.();
      const result = await executeJudgeCanaries({
        request: parsed.data,
        config: input.config,
        configRoot: input.config.configRoot,
        stateRoot: input.stateRoot,
        ...(input.readStateRoots === undefined ? {} : { readStateRoots: input.readStateRoots }),
        ...(input.judgeRuntime === undefined ? {} : { judgeRuntime: input.judgeRuntime }),
        ...(input.transport === undefined ? {} : { transport: input.transport }),
        ...(input.now === undefined ? {} : { now: input.now }),
        signal: c.req.raw.signal,
      });
      return c.json(result, 200, headers);
    } catch {
      return c.json({ code: "JUDGE_CANARIES_FAILED", error: "Model canary judging failed" }, 500, headers);
    }
  });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, { "Cache-Control": "no-store" }));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: MAX_REQUEST_BYTES,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}
