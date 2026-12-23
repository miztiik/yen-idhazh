/** Call only the dated operations on the job's leased first-party listener. */
import { createChildContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readMatchedResponseContext } from "@idhazh/serve-pipeline-apis/response";
import type { z } from "zod";
import {
  readServingResult,
  SERVING_LEASE_HEADER,
  SERVING_ROUTES,
  ServingApiError,
  ServingFailureSchema,
  servingPath,
  TokenIdsSchema,
  TokenPiecesSchema,
} from "./declare-serving-api";
import type {
  GenerateModelCompletionRequest,
  RenderModelTemplateRequest,
  TokenIds,
  TokenizeModelTextRequest,
  TokenPieces,
} from "./declare-serving-api";
import {
  discardServingBody,
  encodeServingRequest,
  readServingWireJson,
  requireServingOrigin,
  sendServingHttp,
  withinServingDeadline,
} from "./native-transport";
import type { ServingHttpSend, ServingLimits } from "./native-transport";

export { ServingApiError } from "./declare-serving-api";

export function createServingClient(input: {
  origin: string;
  lease: string;
  timeoutMs: number;
  limits: ServingLimits;
  context: OperationMetadata;
  signal: AbortSignal;
}, send: ServingHttpSend = sendServingHttp) {
  const { url } = requireServingOrigin(input.origin);
  if (!input.lease.length) throw new ServingApiError("NOT_OWNED");
  const { limits } = input;
  const host = new URL(url).host;

  async function call<T>(
    key: Exclude<keyof typeof SERVING_ROUTES, "schema">,
    responseSchema: z.ZodType<T>, body?: string, signal?: AbortSignal,
  ): Promise<T> {
    const operation = createChildContext(input.context);
    return withinServingDeadline(input.timeoutMs, signal ? [input.signal, signal] : [input.signal], async active => {
      let response: Response;
      try {
        response = await send(new URL(servingPath(key), url), {
          method: SERVING_ROUTES[key].method,
          headers: {
            Host: host,
            [SERVING_LEASE_HEADER]: input.lease,
            ...writeTraceContext(operation),
          },
          body,
          signal: active,
        });
      } catch (error) {
        active.throwIfAborted();
        if (error instanceof ServingApiError) throw error;
        throw new ServingApiError("MODEL_UNREACHABLE");
      }
      if (active.aborted) {
        discardServingBody(response);
        active.throwIfAborted();
      }
      if ((response.status >= 300 && response.status < 400)
        || (response.status !== 403 && !readMatchedResponseContext(response.headers, operation))) {
        discardServingBody(response);
        throw new ServingApiError("BAD_REPLY");
      }
      const raw = await readServingWireJson(response, limits, active);
      if (response.status === 200) return readServingResult(responseSchema, raw);
      const refusal = readServingResult(ServingFailureSchema, raw);
      const error = new ServingApiError(refusal.code, refusal.prompt_tokens, refusal.context_tokens);
      if (error.status !== response.status) throw new ServingApiError("BAD_REPLY");
      throw error;
    });
  }

  function tokenize(body: TokenizeModelTextRequest & { with_pieces: true }, signal?: AbortSignal): Promise<TokenPieces>;
  function tokenize(body: TokenizeModelTextRequest & { with_pieces?: false | undefined }, signal?: AbortSignal): Promise<TokenIds>;
  function tokenize(body: TokenizeModelTextRequest, signal?: AbortSignal): Promise<TokenIds | TokenPieces>;
  async function tokenize(body: TokenizeModelTextRequest, signal?: AbortSignal): Promise<TokenIds | TokenPieces> {
    const bytes = encodeServingRequest(SERVING_ROUTES.tokenize.request, body, limits.max_request_bytes);
    return body.with_pieces
      ? call("tokenize", TokenPiecesSchema, bytes, signal)
      : call("tokenize", TokenIdsSchema, bytes, signal);
  }

  return {
    readiness: () => call("readiness", SERVING_ROUTES.readiness.response),
    async render(body: RenderModelTemplateRequest, signal?: AbortSignal) {
      const bytes = encodeServingRequest(SERVING_ROUTES.render.request, body, limits.max_request_bytes);
      return call("render", SERVING_ROUTES.render.response, bytes, signal);
    },
    tokenize,
    async complete(body: GenerateModelCompletionRequest, signal?: AbortSignal) {
      const bytes = encodeServingRequest(SERVING_ROUTES.complete.request, body, limits.max_request_bytes);
      const reply = await call("complete", SERVING_ROUTES.complete.response, bytes, signal);
      if (reply.model !== undefined && reply.model !== body.model) throw new ServingApiError("BAD_REPLY");
      return reply;
    },
    slots: () => call("slots", SERVING_ROUTES.slots.response),
  };
}
