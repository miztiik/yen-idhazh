/** Route one job's admitted serving operations and record only their terminal outcomes. */
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { createChildContext, createCloudEvent, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { SERVING_EVENT_SOURCE } from "./declare-event-source";
import {
  checkServingRequest,
  describeServingSchemas,
  SERVING_API_VERSION,
  SERVING_LEASE_HEADER,
  SERVING_ROUTES,
  ServingApiError,
  ServingFailureCodeSchema,
  ServingFailureSchema,
  servingPath,
  ServingReadinessSchema,
  ServingStreamFailureSchema,
  STREAM_END,
} from "./declare-serving-api";
import type { ModelCompletionChunk, ServingOperation, ServingReadiness } from "./declare-serving-api";
import { interruptServingBody } from "./native-transport";
import type { NativeServingTransport, ServingLimits } from "./native-transport";
import { reportCompletionProgress } from "./report-completion-progress";

const RequestOccurrence = {
  version: z.literal(SERVING_API_VERSION),
  operation: z.enum(Object.values(SERVING_ROUTES).map(route => route.name)),
  elapsed_ms: z.number().nonnegative(),
};
const RequestOutcome = z.discriminatedUnion("outcome", [
  z.strictObject({ ...RequestOccurrence, outcome: z.literal("completed") }),
  z.strictObject({ ...RequestOccurrence, outcome: z.literal("cancelled") }),
  z.strictObject({ ...RequestOccurrence, outcome: z.literal("refused"), code: ServingFailureCodeSchema }),
  z.strictObject({ ...RequestOccurrence, outcome: z.literal("failed"), code: ServingFailureCodeSchema }),
]);
type RequestResult = { outcome: "completed" | "cancelled" }
  | { outcome: "refused" | "failed"; code: ServingApiError["code"] };

function writeRequestEvent(
  context: OperationMetadata, operation: ServingOperation, started: number, result: RequestResult,
) {
  const event = createCloudEvent({
    source: SERVING_EVENT_SOURCE,
    type: "llama-serving.request",
    context: { traceId: context.traceId, spanId: context.spanId, links: context.links },
    data: { version: SERVING_API_VERSION, operation, elapsed_ms: performance.now() - started, ...result },
    parseData: value => RequestOutcome.parse(value),
  });
  try { writeEventLine(event); }
  catch { /* A closed log does not undo a completed operation. */ }
}

/** A reply already being sent as events; `settled` names how it ended once it has. */
class ServingEventReply {
  constructor(readonly body: ReadableStream<Uint8Array>, readonly settled: Promise<RequestResult>) {}
}

async function relayServingEvents(
  open: (onChunk: (chunk: ModelCompletionChunk) => void, signal: AbortSignal) => Promise<void>, signal: AbortSignal,
): Promise<ServingEventReply> {
  const reader = new AbortController();
  let events!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { events = controller; },
    cancel() { reader.abort(); },
  });
  const active = AbortSignal.any([signal, reader.signal]);
  const encoder = new TextEncoder();
  const send = (data: string) => {
    if (!reader.signal.aborted) events.enqueue(encoder.encode(`data: ${data}\n\n`));
  };
  const first = Promise.withResolvers<void>();
  const running = open(chunk => {
    send(JSON.stringify(chunk));
    first.resolve();
  }, active);
  // A failure before the first event is still a refusal with its own status.
  await Promise.race([first.promise, running]);
  const settled = running.then((): RequestResult => {
    active.throwIfAborted();
    send(STREAM_END);
    return { outcome: "completed" };
  }).catch((error: unknown): RequestResult => {
    const failure = active.aborted ? new ServingApiError("NOT_READY")
      : error instanceof ServingApiError ? error : new ServingApiError("BAD_REPLY");
    send(JSON.stringify(ServingStreamFailureSchema.parse({ failure: describeFailure(failure) })));
    return active.aborted ? { outcome: "cancelled" } : { outcome: "failed", code: failure.code };
  }).finally(() => { if (!reader.signal.aborted) events.close(); });
  return new ServingEventReply(body, settled);
}

const describeFailure = (failure: ServingApiError) => ServingFailureSchema.parse({
  code: failure.code, prompt_tokens: failure.prompt_tokens, context_tokens: failure.context_tokens,
});

export function createServingApp(input: {
  host: string | (() => string);
  lease: string;
  context: OperationMetadata;
  signal: AbortSignal;
  readiness: ServingReadiness;
  transport: NativeServingTransport;
  limits: ServingLimits;
  progressIntervalMs?: number | undefined;
}): ApiApplication {
  const { host, limits, transport } = input;
  const readiness = ServingReadinessSchema.parse(input.readiness);
  const lease = Buffer.from(input.lease, "utf8");
  if (lease.length === 0) throw new ServingApiError("NOT_OWNED");
  const cancellation = new AbortController();
  const pending = new Set<Promise<unknown>>();
  const lifetime = AbortSignal.any([input.signal, cancellation.signal]);
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });

  function track(work: Promise<unknown>) {
    pending.add(work);
    void work.finally(() => pending.delete(work)).catch(() => undefined);
  }

  function admit(request: Request) {
    if (request.headers.get("host") !== (typeof host === "string" ? host : host())
      || request.headers.has("origin") || request.headers.has("authorization")
      || request.headers.has("proxy-authorization")) throw new ServingApiError("NOT_OWNED");
    const supplied = Buffer.from(request.headers.get(SERVING_LEASE_HEADER) ?? "", "utf8");
    if (supplied.length !== lease.length || !timingSafeEqual(supplied, lease)) throw new ServingApiError("NOT_OWNED");
  }

  async function readCommand<T>(request: Request, signal: AbortSignal, schema: z.ZodType<T>): Promise<T> {
    const body = interruptServingBody(request.body, signal);
    const init = { body, signal, duplex: "half" as const };
    const scoped = new Request(request, init);
    try {
      return checkServingRequest(schema, await readOperatorCommand(scoped, limits.max_request_bytes, {
        ms: limits.body_read_timeout_ms,
        onCleanupError: () => { /* An incomplete input cannot be admitted. */ },
      }));
    } finally {
      if (body !== null && !body.locked) void body.cancel().catch(() => undefined);
    }
  }

  function mount(
    key: keyof typeof SERVING_ROUTES,
    execute: (request: Request, signal: AbortSignal, context: OperationMetadata) => unknown | Promise<unknown>,
  ) {
    const route = SERVING_ROUTES[key];
    app.all(servingPath(key), async c => {
      const request = c.req.raw;
      const started = performance.now();
      const signal = AbortSignal.any([request.signal, lifetime]);
      let context = createChildContext(input.context);
      let admitted = false;
      const headers = () => ({ "Cache-Control": "no-store", ...writeTraceContext(context) });
      try {
        admit(request);
        admitted = true;
        const incoming = readTraceContext({
          traceparent: request.headers.get("traceparent") ?? undefined,
          tracestate: request.headers.get("tracestate") ?? undefined,
        });
        if (incoming !== undefined) context = createChildContext(incoming);
        signal.throwIfAborted();
        if (request.method !== route.method || new URL(request.url).search
          || (request.method === "GET" && request.body !== null)) throw new ServingApiError("INVALID_REQUEST");
        c.env?.disableIdleTimeout?.();
        const value = await execute(request, signal, context);
        signal.throwIfAborted();
        if (value instanceof ServingEventReply) {
          track(value.settled);
          const respondingContext = context;
          void value.settled.then(result => writeRequestEvent(respondingContext, route.name, started, result));
          return new Response(value.body, { status: 200, headers: { "Content-Type": "text/event-stream", ...headers() } });
        }
        const body = JSON.stringify(value);
        if (Buffer.byteLength(body) > limits.max_response_bytes) throw new ServingApiError("BAD_REPLY");
        const reply = new Response(body, {
          status: 200, headers: { "Content-Type": "application/json", ...headers() },
        });
        writeRequestEvent(context, route.name, started, { outcome: "completed" });
        return reply;
      } catch (error) {
        const cancelled = admitted && signal.aborted;
        let failure: ServingApiError;
        if (cancelled) {
          failure = new ServingApiError("NOT_READY");
          writeRequestEvent(context, route.name, started, { outcome: "cancelled" });
        } else {
          failure = error instanceof ServingApiError ? error
            : error instanceof CommandBodyError || error instanceof SyntaxError
              ? new ServingApiError(error instanceof CommandBodyError && error.status === 413 ? "REQUEST_TOO_LARGE" : "INVALID_REQUEST")
              : new ServingApiError("BAD_REPLY");
          writeRequestEvent(context, route.name, started, {
            outcome: failure.status < 500 ? "refused" : "failed", code: failure.code,
          });
        }
        return Response.json(describeFailure(failure), { status: failure.status, headers: headers() });
      }
    });
  }

  mount("readiness", () => readiness);
  mount("schema", describeServingSchemas);
  mount("render", async (request, signal) =>
    transport.render(await readCommand(request, signal, SERVING_ROUTES.render.request), signal));
  mount("tokenize", async (request, signal) =>
    transport.tokenize(await readCommand(request, signal, SERVING_ROUTES.tokenize.request), signal));
  mount("complete", async (request, signal, context) => {
    const body = await readCommand(request, signal, SERVING_ROUTES.complete.request);
    if (body.model !== readiness.model_id) throw new ServingApiError("INVALID_REQUEST");
    const complete = () => transport.complete(body, signal);
    if (input.progressIntervalMs === undefined) return complete();
    return reportCompletionProgress({
      intervalMs: input.progressIntervalMs, context, signal, complete,
      readSlots: progressSignal => transport.slots(progressSignal),
    });
  });
  mount("stream", async (request, signal) => {
    const body = await readCommand(request, signal, SERVING_ROUTES.stream.request);
    if (body.model !== readiness.model_id) throw new ServingApiError("INVALID_REQUEST");
    return relayServingEvents((onChunk, active) => transport.stream(body, onChunk, active), signal);
  });
  mount("slots", (_request, signal) => transport.slots(signal));
  app.notFound(() => Response.json({
    code: "INVALID_REQUEST", prompt_tokens: null, context_tokens: null,
  }, { status: 404, headers: { "Cache-Control": "no-store" } }));

  return {
    // Let the JSON reader issue a structured refusal below the listener's hard ceiling.
    maxRequestBodyBytes: limits.max_request_bytes * 2,
    idleTimeoutMode: "per_request_opt_out",
    fetch(request, bindings) {
      const response = Promise.resolve(app.fetch(request, bindings));
      track(response);
      return response;
    },
    async close() {
      cancellation.abort();
      await Promise.allSettled([...pending]);
    },
  };
}
