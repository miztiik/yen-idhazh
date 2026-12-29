/** How does a bounded serving operation reach only the owned loopback listener? */
import { request as requestHttp } from "node:http";
import { Readable } from "node:stream";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { createParser } from "eventsource-parser";
import { z } from "zod";
import {
  checkServingRequest,
  GenerateModelCompletionRequestSchema,
  GenerateModelCompletionResponseSchema,
  ModelCompletionChunkSchema,
  readServingResult,
  RenderModelTemplateRequestSchema,
  RenderModelTemplateResponseSchema,
  ServingApiError,
  STREAM_END,
  StreamModelCompletionRequestSchema,
  TokenIdsSchema,
  TokenizeModelTextRequestSchema,
  TokenPiecesSchema,
} from "./declare-serving-api";
import type {
  GenerateModelCompletionRequest,
  ModelCompletionChunk,
  ReadModelSlotsResponse,
  RenderModelTemplateRequest,
  StreamModelCompletionRequest,
  TokenizeModelTextRequest,
} from "./declare-serving-api";
import type { ServingSettings } from "./load-serving-settings";
import { parseNativeModelOrigin } from "./read-native-model";
import type { NativeModelOrigin } from "./read-native-model";

export type ServingLimits = Pick<ServingSettings, "max_request_bytes" | "max_response_bytes" | "body_read_timeout_ms">;

type LoopbackRequest = {
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string | undefined;
  signal: AbortSignal;
};
export type ServingHttpSend = (target: URL, init: LoopbackRequest) => Promise<Response>;

export function requireServingOrigin(origin: string | NativeModelOrigin): NativeModelOrigin {
  const parsed = parseNativeModelOrigin(typeof origin === "string" ? origin : origin.url);
  if (parsed === undefined || (typeof origin !== "string" && (origin.host !== parsed.host || origin.port !== parsed.port))) {
    throw new ServingApiError("NOT_OWNED");
  }
  return parsed;
}

export const sendServingHttp: ServingHttpSend = (target, { method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // A one-shot direct agent neither selects a proxy nor reuses an earlier listener's socket.
    const request = requestHttp(target, {
      method,
      agent: false,
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "identity",
        ...(body === undefined ? {} : {
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(body)),
        }),
        ...headers,
      },
    }, incoming => {
      try {
        const status = incoming.statusCode;
        if (status === undefined || status < 200 || status > 599) throw new ServingApiError("BAD_REPLY");
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (typeof value === "string") responseHeaders.set(name, value);
          else if (value !== undefined) for (const part of value) responseHeaders.append(name, part);
        }
        const noBody = status === 204 || status === 205 || status === 304;
        if (noBody) incoming.destroy();
        const stream = noBody ? null : Readable.toWeb(incoming, {
          strategy: { highWaterMark: incoming.readableHighWaterMark, size: (chunk: Uint8Array) => chunk.byteLength },
        }) as unknown as ReadableStream<Uint8Array>;
        resolve(new Response(stream, { status, headers: responseHeaders }));
      } catch {
        incoming.destroy();
        reject(new ServingApiError("BAD_REPLY"));
      }
    });
    const onAbort = () => {
      request.destroy();
      reject(signal.reason);
    };
    request.once("error", reject);
    request.once("close", () => {
      signal.removeEventListener("abort", onAbort);
      reject(new ServingApiError("MODEL_UNREACHABLE"));
    });
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    request.end(body);
  });

export async function withinServingDeadline<T>(
  timeoutMs: number, sources: readonly AbortSignal[], work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const deadline = new AbortController();
  const signal = AbortSignal.any([...sources, deadline.signal]);
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  try {
    signal.throwIfAborted();
    const value = await work(signal);
    signal.throwIfAborted();
    return value;
  } catch (error) {
    for (const source of sources) source.throwIfAborted();
    if (deadline.signal.aborted) throw new ServingApiError("MODEL_TIMED_OUT");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function encodeServingRequest<T>(schema: z.ZodType<T>, body: T, maxBytes: number): string {
  let encoded: string | undefined;
  try { encoded = JSON.stringify(body); }
  catch { throw new ServingApiError("INVALID_REQUEST"); }
  if (encoded === undefined) throw new ServingApiError("INVALID_REQUEST");
  if (Buffer.byteLength(encoded) > maxBytes) throw new ServingApiError("REQUEST_TOO_LARGE");
  checkServingRequest(schema, JSON.parse(encoded));
  return encoded;
}

export function discardServingBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

export function interruptServingBody(
  body: ReadableStream<Uint8Array> | null, signal: AbortSignal,
): ReadableStream<Uint8Array> | null {
  if (body === null) return null;
  const reader = body.getReader();
  let closed = false;
  let onAbort: () => void;
  function finish(cancel: boolean, reason?: unknown) {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", onAbort);
    if (cancel) void reader.cancel(reason).catch(() => undefined);
    reader.releaseLock();
  }
  return new ReadableStream({
    start(controller) {
      onAbort = () => {
        controller.error(signal.reason);
        finish(true, signal.reason);
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    },
    async pull(controller) {
      try {
        const next = await reader.read();
        if (closed) return;
        if (!next.done) controller.enqueue(next.value);
        else {
          finish(false);
          controller.close();
        }
      } catch (error) {
        if (!closed) {
          finish(false);
          controller.error(error);
        }
      }
    },
    cancel(reason) { finish(true, reason); },
  }, { highWaterMark: 0 });
}

export function readServingWireJson(response: Response, limits: ServingLimits, signal: AbortSignal): Promise<unknown> {
  return withinServingDeadline(limits.body_read_timeout_ms, [signal], async readSignal => {
    const encoding = response.headers.get("content-encoding");
    const length = response.headers.get("content-length");
    if ((encoding !== null && encoding !== "identity") ||
      (length !== null && /^\d+$/u.test(length) && Number(length) > limits.max_response_bytes)) {
      discardServingBody(response);
      throw new ServingApiError("BAD_REPLY");
    }
    const body = interruptServingBody(response.body, readSignal);
    try { return await readOwnedResponse(new Response(body), limits.max_response_bytes); }
    catch {
      readSignal.throwIfAborted();
      throw new ServingApiError("BAD_REPLY");
    }
  });
}

const NativeContextRefusal = z.object({
  error: z.object({
    type: z.literal("exceed_context_size_error"),
    n_prompt_tokens: z.unknown().optional(),
    n_ctx: z.unknown().optional(),
  }),
});
// An error llama-server reports after a stream has begun; only its class crosses the adapter.
const NativeStreamRefusal = z.object({ error: z.object({ code: z.unknown(), type: z.unknown() }) });
const NativeSlot = z.discriminatedUnion("is_processing", [
  z.object({ is_processing: z.literal(false) }),
  z.object({
    is_processing: z.literal(true),
    id_task: z.int().nonnegative(),
    n_prompt_tokens_processed: z.int().nonnegative(),
    next_token: z.tuple([z.object({ n_decoded: z.int().nonnegative() })]),
  }),
]);

function contextRefusal(raw: unknown): ServingApiError | null {
  const exceeded = NativeContextRefusal.safeParse(raw);
  if (!exceeded.success) return null;
  const { n_prompt_tokens, n_ctx } = exceeded.data.error;
  return new ServingApiError(
    "CONTEXT_EXCEEDED",
    z.int().nonnegative().safeParse(n_prompt_tokens).data ?? null,
    z.int().positive().safeParse(n_ctx).data ?? null,
  );
}

async function readNativeRefusal(response: Response, limits: ServingLimits, signal: AbortSignal): Promise<never> {
  if (response.status === 400) {
    let raw: unknown;
    try { raw = await readServingWireJson(response, limits, signal); }
    catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ServingApiError) || error.code !== "BAD_REPLY") throw error;
    }
    const exceeded = contextRefusal(raw);
    if (exceeded) throw exceeded;
  } else {
    discardServingBody(response);
  }
  if (response.status === 503) throw new ServingApiError("NOT_READY");
  if (response.status === 504) throw new ServingApiError("MODEL_TIMED_OUT");
  if (response.status >= 500) throw new ServingApiError("MODEL_UNREACHABLE");
  if (response.status >= 400) throw new ServingApiError("MODEL_REFUSED");
  throw new ServingApiError("BAD_REPLY");
}

export function readServingEventJson(data: string): unknown {
  try { return JSON.parse(data); }
  catch { throw new ServingApiError("BAD_REPLY"); }
}

/** Hand on each `data:` event as it arrives; the reply is whole only once the end marker does. */
export async function readServingEvents(
  response: Response, limits: ServingLimits, signal: AbortSignal, onData: (data: string) => void,
): Promise<void> {
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  const encoding = response.headers.get("content-encoding");
  const body = type === "text/event-stream" && (encoding === null || encoding === "identity")
    ? interruptServingBody(response.body, signal) : null;
  if (body === null) {
    discardServingBody(response);
    throw new ServingApiError("BAD_REPLY");
  }
  let ended = false;
  const parser = createParser({ onEvent: ({ data }) => {
    if (data === STREAM_END) ended = true;
    else if (!ended) onData(data);
  } });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = body.getReader();
  let size = 0;
  try {
    while (!ended) {
      const next = await reader.read().catch(() => {
        signal.throwIfAborted();
        throw new ServingApiError("MODEL_UNREACHABLE");
      });
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limits.max_response_bytes) throw new ServingApiError("BAD_REPLY");
      let text: string;
      try { text = decoder.decode(next.value, { stream: true }); }
      catch { throw new ServingApiError("BAD_REPLY"); }
      parser.feed(text);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  signal.throwIfAborted();
  if (!ended) throw new ServingApiError("BAD_REPLY");
}

export type NativeServingTransport = ReturnType<typeof createNativeServingTransport>;

export function createNativeServingTransport(input: {
  origin: string | NativeModelOrigin;
  assertOwned: () => void;
  timeoutMs: number;
  signal: AbortSignal;
  limits: ServingLimits;
}, send: ServingHttpSend = sendServingHttp) {
  const { url } = requireServingOrigin(input.origin);
  const { limits } = input;

  function verifyOwner(signal: AbortSignal) {
    signal.throwIfAborted();
    try { input.assertOwned(); }
    catch {
      signal.throwIfAborted();
      throw new ServingApiError("NOT_READY");
    }
  }

  async function exchange(
    path: "/apply-template" | "/tokenize" | "/v1/chat/completions" | "/slots",
    bytes: string | undefined, signal: AbortSignal | undefined,
    read: (response: Response, signal: AbortSignal) => Promise<unknown>
      = (response, active) => readServingWireJson(response, limits, active),
  ): Promise<unknown> {
    return withinServingDeadline(input.timeoutMs, signal ? [input.signal, signal] : [input.signal], async active => {
      verifyOwner(active);
      let response: Response;
      try {
        response = await send(new URL(path, url), {
          method: bytes === undefined ? "GET" : "POST", body: bytes, signal: active,
        });
      } catch (error) {
        active.throwIfAborted();
        if (error instanceof ServingApiError) throw error;
        throw new ServingApiError("MODEL_UNREACHABLE");
      }
      try {
        if (active.aborted) {
          discardServingBody(response);
          active.throwIfAborted();
        }
        if (path === "/slots" && (response.status === 404 || response.status === 501)) {
          discardServingBody(response);
          return null;
        }
        if (response.status !== 200) return await readNativeRefusal(response, limits, active);
        return await read(response, active);
      } finally {
        verifyOwner(active);
      }
    });
  }

  return {
    async render(body: RenderModelTemplateRequest, signal?: AbortSignal) {
      const bytes = encodeServingRequest(RenderModelTemplateRequestSchema, body, limits.max_request_bytes);
      return readServingResult(RenderModelTemplateResponseSchema, await exchange("/apply-template", bytes, signal));
    },
    async tokenize(body: TokenizeModelTextRequest, signal?: AbortSignal) {
      const bytes = encodeServingRequest(TokenizeModelTextRequestSchema, body, limits.max_request_bytes);
      const raw = await exchange("/tokenize", bytes, signal);
      return body.with_pieces ? readServingResult(TokenPiecesSchema, raw) : readServingResult(TokenIdsSchema, raw);
    },
    async complete(body: GenerateModelCompletionRequest, signal?: AbortSignal) {
      const bytes = encodeServingRequest(GenerateModelCompletionRequestSchema, body, limits.max_request_bytes);
      const reply = readServingResult(GenerateModelCompletionResponseSchema, await exchange("/v1/chat/completions", bytes, signal));
      if (reply.model !== undefined && reply.model !== body.model) throw new ServingApiError("BAD_REPLY");
      return reply;
    },
    async stream(body: StreamModelCompletionRequest, onChunk: (chunk: ModelCompletionChunk) => void, signal?: AbortSignal) {
      const bytes = encodeServingRequest(StreamModelCompletionRequestSchema, body, limits.max_request_bytes);
      await exchange("/v1/chat/completions", bytes, signal, (response, active) => {
        verifyOwner(active);
        return readServingEvents(response, limits, active, data => {
          const event = readServingEventJson(data);
          const refused = NativeStreamRefusal.safeParse(event);
          if (refused.success) {
            const status = z.int().safeParse(refused.data.error.code).data ?? 500;
            throw contextRefusal(event) ?? new ServingApiError(status >= 500 ? "MODEL_UNREACHABLE" : "MODEL_REFUSED");
          }
          const chunk = readServingResult(ModelCompletionChunkSchema, event);
          if (chunk.model !== undefined && chunk.model !== body.model) throw new ServingApiError("BAD_REPLY");
          onChunk(chunk);
        });
      });
    },
    async slots(signal?: AbortSignal): Promise<ReadModelSlotsResponse> {
      const raw = await exchange("/slots", undefined, signal);
      if (raw === null) return null;
      if (!Array.isArray(raw)) throw new ServingApiError("BAD_REPLY");
      // The existing monitoring view represents one dedicated slot, never a native slot dump.
      if (raw.length !== 1) return null;
      const slot = readServingResult(NativeSlot, raw[0]);
      return slot.is_processing ? {
        state: "processing",
        task_id: slot.id_task,
        prompt_tokens_processed: slot.n_prompt_tokens_processed,
        tokens_decoded: slot.next_token[0].n_decoded,
      } : { state: "idle" };
    },
  };
}
