/** Guard the search routes, serve ordered requests one forward at a time and drain admitted work before disposal. */
import { timingSafeEqual } from "node:crypto";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import type { EncoderErrorCode } from "./declare-encoder-contracts";
import {
  boundedSearchRequest, describeSearchRoutes, SEARCH_ENCODE_PATH, SEARCH_HEALTH_PATH, SEARCH_LEASE_HEADER,
  SEARCH_SCHEMA_PATH, SEARCH_VERSION, SearchHealthSchema, SearchRefusalSchema,
} from "./declare-search-contracts";
import type { SearchSettings } from "./declare-search-contracts";
import { emitSearchEvent, requestContext } from "./create-search-event";
import { encodeSearchTexts, SearchEncodingFailure } from "./encode-search-texts";
import type { SearchModel } from "./load-search-model";
import { createSearchQueue } from "./queue-search-requests";
import type { SearchQueue } from "./queue-search-requests";

type Route = (request: Request, operation: OperationMetadata, bindings?: ApiBindings) => Response | Promise<Response>;

function reply(body: unknown, status = 200, headers?: Record<string, string>) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function refusal(code: EncoderErrorCode, status: number, headers?: Record<string, string>) {
  return reply(SearchRefusalSchema.parse({ version: SEARCH_VERSION, status: "refused", code }), status, headers);
}

// A caller that leaves, or a server that is closing, aborts the request's signal; a half-sent body would otherwise
// hold the read, and the shutdown, until the read's own timeout.
function readBody(request: Request, maxBytes: number, timeout: { ms: number; onCleanupError: () => void }) {
  return new Promise<unknown>((resolve, reject) => {
    const leave = () => reject(new CommandBodyError(400, "Operator request aborted"));
    request.signal.addEventListener("abort", leave, { once: true });
    readOperatorCommand(request, maxBytes, timeout).then(resolve, reject)
      .finally(() => request.signal.removeEventListener("abort", leave));
  });
}

export function createSearchApp(input: {
  settings: SearchSettings; model: SearchModel; lease: string; host: string | (() => string);
  context: OperationMetadata; queue?: SearchQueue;
}): ApiApplication {
  const { settings, model, context } = input;
  const queue = input.queue ?? createSearchQueue(settings.max_queued_requests);
  const requestSchema = boundedSearchRequest({ max_texts: settings.max_texts, max_tokens: model.capacity });
  const schema = describeSearchRoutes(requestSchema);
  const lease = Buffer.from(input.lease);
  const host = typeof input.host === "function" ? input.host : () => input.host as string;
  let closing = false;
  let failed = false;

  const refuse = (operation: OperationMetadata, code: EncoderErrorCode, status: number, headers?: Record<string, string>) => {
    emitSearchEvent("search-encoder.request", { version: SEARCH_VERSION, phase: "refused", code }, operation);
    return refusal(code, status, headers);
  };

  async function encode(request: Request, operation: OperationMetadata, bindings?: ApiBindings) {
    if (failed) return refuse(operation, "ENCODING_FAILED", 503);
    if (closing) return refuse(operation, "BUSY", 503);
    // The body is read and validated before the request takes a queue place, so the timeout bounds the read alone.
    let body: unknown;
    try {
      body = await readBody(request, settings.max_body_bytes, {
        ms: settings.request_timeout_ms,
        onCleanupError: () => emitSearchEvent("search-encoder.request",
          { version: SEARCH_VERSION, phase: "refused", code: "INPUT_TIMEOUT" }, operation),
      });
    } catch (error) {
      if (error instanceof CommandBodyError) return refuse(operation, error.reason, error.status === 413 ? 413 : 422);
      if (error instanceof SyntaxError) return refuse(operation, "INVALID_REQUEST", 422);
      throw error;
    }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) return refuse(operation, "INVALID_REQUEST", 422);
    // A queued request can outwait the listener's idle cutoff, so the connection stops idling out once the body is in.
    bindings?.disableIdleTimeout?.();
    const turn = await queue.acquire(request.signal);
    if (turn === "BUSY") return refuse(operation, "BUSY", 503);
    // Closing the listener aborts every request's signal before it closes this application.
    if (turn === "ABORTED") return closing ? refuse(operation, "BUSY", 503) : refuse(operation, "INVALID_REQUEST", 422);
    let result: Awaited<ReturnType<typeof encodeSearchTexts>>;
    try {
      if (failed) return refuse(operation, "ENCODING_FAILED", 503, writeTraceContext(operation));
      result = await encodeSearchTexts({
        texts: parsed.data.texts, maxTokens: parsed.data.max_tokens, settings, model,
      });
    } catch (error) {
      if (!(error instanceof SearchEncodingFailure)) throw error;
      failed = true;
      emitSearchEvent("search-encoder.request",
        { version: SEARCH_VERSION, phase: "failed", code: "ENCODING_FAILED", work: error.work }, operation);
      return refusal("ENCODING_FAILED", 500, writeTraceContext(operation));
    } finally {
      turn.release();
    }
    const encoded = JSON.stringify(result);
    if (Buffer.byteLength(encoded) > settings.max_response_bytes) {
      emitSearchEvent("search-encoder.request",
        { version: SEARCH_VERSION, phase: "failed", code: "RESPONSE_TOO_LARGE", work: result.work }, operation);
      return refusal("RESPONSE_TOO_LARGE", 500, writeTraceContext(operation));
    }
    emitSearchEvent("search-encoder.request",
      { version: SEARCH_VERSION, phase: "completed", work: result.work, queue_ms: turn.queuedMs }, operation);
    return new Response(encoded, {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...writeTraceContext(operation) },
    });
  }

  const routes = new Map<string, { method: string; handle: Route }>([
    [SEARCH_ENCODE_PATH, { method: "POST", handle: encode }],
    [SEARCH_HEALTH_PATH, { method: "GET", handle: () => reply(SearchHealthSchema.parse({
      version: SEARCH_VERSION, status: failed || closing ? "failed" : "ready", pid: process.pid, encoder: model.identity,
    })) }],
    [SEARCH_SCHEMA_PATH, { method: "GET", handle: () => reply(schema) }],
  ]);

  function checkCaller(request: Request): EncoderErrorCode | null {
    if (request.headers.get("host") !== host()) return "HOST_FORBIDDEN";
    if (request.headers.has("origin")) return "ORIGIN_FORBIDDEN";
    const supplied = Buffer.from(request.headers.get(SEARCH_LEASE_HEADER) ?? "");
    return supplied.length === lease.length && timingSafeEqual(supplied, lease) ? null : "LEASE_FORBIDDEN";
  }

  return {
    maxRequestBodyBytes: settings.max_body_bytes,
    idleTimeoutMode: "per_request_opt_out",
    async fetch(request, bindings) {
      const operation = requestContext(request, context);
      try {
        const forbidden = checkCaller(request);
        if (forbidden !== null) return refuse(operation, forbidden, 403);
        const route = routes.get(new URL(request.url).pathname);
        if (route === undefined) return refuse(operation, "NOT_FOUND", 404);
        if (request.method !== route.method) return refuse(operation, "METHOD_NOT_ALLOWED", 405, { Allow: route.method });
        return await route.handle(request, operation, bindings);
      } catch {
        failed = true;
        return refuse(operation, "ENCODING_FAILED", 500);
      }
    },
    async close() {
      closing = true;
      try { await queue.close(); }
      finally { await model.close(); }
    },
  };
}
