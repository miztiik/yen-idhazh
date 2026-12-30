/** Which requests does a job-local model server admit, and how is each answered? */
import { createChildContext, createCloudEvent, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { FailureSchema, ServingError } from "./declare-serving-failures";
import type { FailureCode } from "./declare-serving-failures";

/**
 * A `read` answers at once. An `admit` refuses a bad body with a ServingError before the request waits its turn for
 * the model, then returns the work to run in that turn.
 */
export type ModelOperation = { name: string; path: string } & (
  | { read: () => Promise<object> }
  | { admit: (body: unknown) => (signal: AbortSignal) => Promise<object> }
);

export function createCompletionApp(input: {
  host: string;
  /** A private token every request must carry in `header`; left out, the host check alone admits. */
  lease?: { header: string; value: string };
  version: string;
  eventSource: string;
  eventType: string;
  maxRequestBytes: number;
  requestTimeoutMs: number;
  operations: readonly ModelOperation[];
}) {
  const lease = input.lease === undefined ? null : Buffer.from(input.lease.value);
  const holdsLease = (c: Context) => {
    if (lease === null) return true;
    const supplied = Buffer.from(c.req.header(input.lease!.header) ?? "");
    return supplied.length === lease.length && timingSafeEqual(supplied, lease);
  };
  const outcomeSchema = z.strictObject({
    version: z.literal(input.version),
    operation: z.string().min(1),
    elapsed_ms: z.number().nonnegative(),
    outcome: z.enum(["completed", "refused", "failed"]),
    code: z.string().nullable(),
  });
  // The model answers one request at a time; queueing here keeps each request's timings its own.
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
      if (c.req.header("origin") !== undefined || c.req.header("host") !== input.host || !holdsLease(c)) {
        throw new ServingError("NOT_OWNED");
      }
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
      source: input.eventSource,
      type: input.eventType,
      context,
      data: {
        version: input.version, operation, elapsed_ms: performance.now() - started,
        outcome: code === null ? "completed" : response.status < 500 ? "refused" : "failed", code,
      },
      parseData: value => outcomeSchema.parse(value),
    }));
    return response;
  }

  const app = new Hono({ strict: true });
  for (const operation of input.operations) {
    if ("read" in operation) {
      app.get(operation.path, c => answer(c, operation.name, operation.read));
      continue;
    }
    app.post(
      operation.path,
      bodyLimit({
        maxSize: input.maxRequestBytes,
        onError: c => answer(c, operation.name, async () => { throw new ServingError("REQUEST_TOO_LARGE"); }),
      }),
      c => answer(c, operation.name, async signal => {
        const work = operation.admit(await c.req.json().catch(() => null));
        const run = queue.then(() => work(signal));
        queue = run.catch(() => undefined);
        return run;
      }),
    );
  }
  app.notFound(c => c.json({ code: "INVALID_REQUEST", prompt_tokens: null, context_tokens: null }, 404));
  return app;
}
