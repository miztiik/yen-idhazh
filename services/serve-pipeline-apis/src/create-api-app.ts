/** How does a native-built application acquire one listener, cancellation and awaited cleanup? */
import { Hono } from "hono";
import { createChildContext, createRootContext, readTraceContext } from "@idhazh/common-contracts";
import { createRequestFailureEvent } from "./create-request-failure-event";
import type { RequestFailureEvent } from "./create-request-failure-event";
import { createRequestCompletionEvent } from "./create-request-completion-event";
import type { RequestCompletionEvent, ServerName } from "./create-request-completion-event";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { API_HEALTH_PATH } from "./api-startup";
import type { ApiReady } from "./api-startup";
import { apiOrigin } from "./load-settings";
import type { HonoServerSettings } from "./load-settings";

export type ApiIdleTimeoutMode = "bounded" | "per_request_opt_out";
export type ApiBindings = {
  beginPlanning?: () => void;
  beginDelivery?: () => void;
  disableIdleTimeout?: () => void;
  stage_origin?: string;
};
export type ApiApplication = {
  maxRequestBodyBytes: number;
  idleTimeoutMode: ApiIdleTimeoutMode;
  fetch: (request: Request, bindings?: ApiBindings) => Response | Promise<Response>;
  close: () => Promise<void>;
};

// The caller's trace where it sends one, so a request's lines join the task that made it.
function readRequestContext(headers: Headers) {
  const parent = readTraceContext({
    traceparent: headers.get("traceparent") ?? undefined, tracestate: headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

export function createApiApp(input: ({ identity: ApiReady } | { name: ServerName }) & {
  create: (signal: AbortSignal) => ApiApplication;
  writeEvent?: (event: RequestFailureEvent | RequestCompletionEvent) => void;
}): ApiApplication {
  // A server with its own health route and no listener identity names itself.
  const identity = "identity" in input ? input.identity : undefined;
  const group = "identity" in input ? input.identity.group : input.name;
  const writeEvent = input.writeEvent
    ?? ((event: RequestFailureEvent | RequestCompletionEvent) => { writeEventLine(event); });
  const app = new Hono<{ Bindings: ApiBindings }>();
  const cancellation = new AbortController();
  const pending = new Set<Promise<Response>>();
  const native = input.create(cancellation.signal);
  app.use("*", async (c, next) => {
    const started = performance.now();
    await next();
    writeEvent(createRequestCompletionEvent({
      context: readRequestContext(c.req.raw.headers), group, method: c.req.method,
      path: c.req.path, status: c.res.status, duration_ms: performance.now() - started,
    }));
  });
  if (identity !== undefined) {
    app.get(API_HEALTH_PATH, c => c.json({ identity }, 200, { "Cache-Control": "no-store" }));
  }
  app.all("*", c => native.fetch(c.req.raw, c.env));
  app.onError((_error, c) => {
    writeEvent(createRequestFailureEvent({ context: readRequestContext(c.req.raw.headers) }));
    return c.json({ code: "API_OPERATION_FAILED" }, 500, { "Cache-Control": "no-store" });
  });
  let closed = false;
  let closing: Promise<void> | undefined;
  return {
    maxRequestBodyBytes: native.maxRequestBodyBytes,
    idleTimeoutMode: native.idleTimeoutMode,
    fetch(request: Request, bindings?: ApiBindings): Promise<Response> {
      if (closed) return Promise.resolve(Response.json({ code: "SERVER_CLOSING" }, { status: 503 }));
      const current = new Request(request, { signal: AbortSignal.any([request.signal, cancellation.signal]) });
      const response = Promise.resolve(app.fetch(current, bindings));
      pending.add(response);
      void response.finally(() => pending.delete(response)).catch(() => {});
      return response;
    },
    close(): Promise<void> {
      if (closing !== undefined) return closing;
      closed = true;
      cancellation.abort(new Error("Pipeline API task stopped"));
      closing = (async () => {
        const results = await Promise.allSettled([
          native.close(), ...pending,
        ]);
        const failures = results.filter(result => result.status === "rejected").map(result => result.reason);
        if (failures.length) throw new AggregateError(failures, "Pipeline API module cleanup failed");
      })();
      return closing;
    },
  };
}

export async function serveApiApp(
  // Supervision belongs to whoever runs the server, not to its listener.
  settings: Omit<HonoServerSettings, "supervision"> & Partial<Pick<HonoServerSettings, "supervision">>,
  app: ApiApplication,
) {
  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      hostname: settings.hostname, port: settings.port, idleTimeout: settings.idle_timeout_seconds,
      maxRequestBodySize: app.maxRequestBodyBytes,
      fetch(request, listener) {
        const timeoutBindings: ApiBindings = app.idleTimeoutMode === "per_request_opt_out"
          ? {
              beginPlanning: () => listener.timeout(request, 0),
              beginDelivery: () => listener.timeout(request, 0),
              disableIdleTimeout: () => listener.timeout(request, 0),
            }
          : {};
        return app.fetch(request, {
          ...timeoutBindings,
          stage_origin: apiOrigin({ hostname: settings.hostname, port: listener.port! }),
        });
      },
    });
  } catch (original) {
    try { await app.close(); }
    catch (cleanup) { throw new AggregateError([original, cleanup], "Listener startup and module cleanup failed"); }
    throw original;
  }
  let stopping: Promise<void> | undefined;
  return {
    port: server.port,
    hostname: server.hostname,
    stop(force = false): Promise<void> {
      if (force && stopping !== undefined) {
        return Promise.all([stopping, server.stop(true)]).then(() => undefined);
      }
      stopping ??= (async () => {
        const results = await Promise.allSettled([app.close(), server.stop(force)]);
        const failures = results.filter(result => result.status === "rejected").map(result => result.reason);
        if (failures.length) throw new AggregateError(failures, "Pipeline API shutdown failed");
      })();
      return stopping;
    },
  };
}
