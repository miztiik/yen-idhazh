/** Host a generic safe-persist HTTP API on delivery:8789 with startup-pinned permissions. */
import { Hono } from "hono";
import { z } from "zod";
import {
  CANARY_RUN_VERSION,
  createChildContext,
  createRootContext,
  readTraceContext,
  writeTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import {
  DeliveryPathSchema,
  safe_persist_data,
  SafePersistDataCommitterSchema,
} from "@idhazh/data-delivery";
import type { SafePersistDataCommitter } from "@idhazh/data-delivery";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import {
  GET_GUARDRAILS_DELIVERY_HEALTH_PATH,
  PERSIST_GUARDRAILS_DATA_PATH,
} from "./api-paths";

const MAX_REQUEST_BYTES = 65_536;
const BODY_READ_TIMEOUT_MS = 5_000;

export const PersistGuardrailsRequestSchema = z.strictObject({
  paths: z.array(DeliveryPathSchema).min(1),
  message: z.string().trim().min(1).max(200),
});
export type PersistGuardrailsRequest = z.infer<typeof PersistGuardrailsRequestSchema>;

export type GuardrailsDeliveryAppInputs = {
  repositoryRoot: string;
  permittedPaths: readonly string[];
  committer: SafePersistDataCommitter;
  retry: {
    deadline_seconds: Record<string, number>;
    base_step_seconds: number;
    ceiling_seconds: number;
    ceiling_after: number;
  };
  persist?: typeof safe_persist_data;
};

function requestContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

export function createGuardrailsDeliveryApp(input: GuardrailsDeliveryAppInputs): ApiApplication {
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const deliver = input.persist ?? safe_persist_data;
  const committer = SafePersistDataCommitterSchema.parse(input.committer);

  app.all(GET_GUARDRAILS_DELIVERY_HEALTH_PATH, c => {
    if (c.req.method !== "GET") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "GET",
        "Cache-Control": "no-store",
      });
    }
    return c.json({
      status: "ok",
      version: CANARY_RUN_VERSION,
      permitted_paths: [...input.permittedPaths],
    }, 200, { "Cache-Control": "no-store" });
  });

  app.all(PERSIST_GUARDRAILS_DATA_PATH, async c => {
    if (c.req.method !== "POST") {
      return c.json({ error: "Method not allowed" }, 405, {
        Allow: "POST",
        "Cache-Control": "no-store",
      });
    }
    const context = requestContext(c.req.raw);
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
      return c.json({ code: "DELIVERY_FAILED", error: "Failed to read delivery request" }, 500, headers);
    }

    const parsed = PersistGuardrailsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { code: "INVALID_REQUEST", error: "Delivery payload failed schema validation" },
        400,
        headers,
      );
    }

    try {
      const result = await deliver({
        sourceRoot: input.repositoryRoot,
        files: parsed.data.paths.map(rel => ({ sourcePath: rel, targetPath: rel })),
        permittedPaths: [...input.permittedPaths],
        destination: { kind: "git", repository: input.repositoryRoot },
        committer,
        message: parsed.data.message,
        retry: input.retry,
      });
      return c.json(result, 200, headers);
    } catch {
      return c.json({ code: "DELIVERY_FAILED", error: "Data delivery did not complete" }, 500, headers);
    }
  });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, { "Cache-Control": "no-store" }));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: MAX_REQUEST_BYTES,
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}
