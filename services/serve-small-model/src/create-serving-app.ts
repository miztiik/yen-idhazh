/** Which requests does the server admit, and how is each answered? */
import { createChildContext, createCloudEvent, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { SMALL_MODEL_EVENT_SOURCE } from "./declare-event-source";
import {
  CompletionRequestSchema, CompletionResponseSchema, FailureSchema, ReadinessSchema, ROUTES, ServingError,
  SMALL_MODEL_API_VERSION,
} from "./declare-serving-contracts";
import type { CompletionRequest, CompletionResponse, FailureCode, Readiness } from "./declare-serving-contracts";

const RequestOutcome = z.strictObject({
  version: z.literal(SMALL_MODEL_API_VERSION),
  operation: z.string().min(1),
  elapsed_ms: z.number().nonnegative(),
  outcome: z.enum(["completed", "refused", "failed"]),
  code: z.string().nullable(),
});

export function createServingApp(input: {
  host: string;
  readiness: Readiness;
  complete: (request: CompletionRequest, signal: AbortSignal) => Promise<CompletionResponse>;
  maxRequestBytes: number;
  requestTimeoutMs: number;
}) {
  const readiness = ReadinessSchema.parse(input.readiness);
  // The engine answers one request at a time; queueing here keeps each request's timings its own.
  let queue: Promise<unknown> = Promise.resolve();

  async function answer(c: Context, operation: string, execute: (signal: AbortSignal) => Promise<object>) {
    const started = performance.now();
    const incoming = readTraceContext({ traceparent: c.req.header("traceparent"), tracestate: c.req.header("tracestate") });
    const context = createChildContext(incoming ?? createRootContext());
    const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(input.requestTimeoutMs)]);
    let code: FailureCode | null = null;
    let response: Response;
    try {
      // A browser page sends Origin, and a rebound DNS name sends a foreign Host.
      if (c.req.header("origin") !== undefined || c.req.header("host") !== input.host) throw new ServingError("NOT_OWNED");
      response = c.json(await execute(signal));
    } catch (error) {
      const failure = error instanceof ServingError ? error
        : new ServingError(signal.aborted ? "MODEL_TIMED_OUT" : "BAD_REPLY");
      code = failure.code;
      response = c.json(FailureSchema.parse({ code, prompt_tokens: null, context_tokens: null }), failure.status);
    }
    for (const [name, value] of Object.entries(writeTraceContext(context))) response.headers.set(name, value);
    response.headers.set("Cache-Control", "no-store");
    writeEventLine(createCloudEvent({
      source: SMALL_MODEL_EVENT_SOURCE,
      type: "serve-small-model.request",
      context,
      data: {
        version: SMALL_MODEL_API_VERSION, operation, elapsed_ms: performance.now() - started,
        outcome: code === null ? "completed" : response.status < 500 ? "refused" : "failed", code,
      },
      parseData: value => RequestOutcome.parse(value),
    }));
    return response;
  }

  const app = new Hono({ strict: true });
  app.get(ROUTES.readiness, c => answer(c, "get-model-readiness", async () => readiness));
  app.get(ROUTES.schema, c => answer(c, "get-small-model-schema", async () => ({
    version: SMALL_MODEL_API_VERSION,
    request: z.toJSONSchema(CompletionRequestSchema),
    response: z.toJSONSchema(CompletionResponseSchema),
    readiness: z.toJSONSchema(ReadinessSchema),
    failure: z.toJSONSchema(FailureSchema),
  })));
  app.post(
    ROUTES.complete,
    bodyLimit({
      maxSize: input.maxRequestBytes,
      onError: c => answer(c, "generate-model-completion", async () => { throw new ServingError("REQUEST_TOO_LARGE"); }),
    }),
    c => answer(c, "generate-model-completion", async signal => {
      const parsed = CompletionRequestSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || parsed.data.model !== readiness.model_id) throw new ServingError("INVALID_REQUEST");
      const run = queue.then(() => input.complete(parsed.data, signal));
      queue = run.catch(() => undefined);
      return run;
    }),
  );
  app.notFound(c => c.json({ code: "INVALID_REQUEST", prompt_tokens: null, context_tokens: null }, 404));
  return app;
}
