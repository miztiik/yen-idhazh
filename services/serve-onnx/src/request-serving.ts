/** How does a caller ask the running ONNX server? */
import { requestModelServer } from "@idhazh/serve-model-completions/client";
import {
  CompletionRequestSchema, CompletionResponseSchema, ONNX_LEASE_HEADER, ReadinessSchema, RenderRequestSchema,
  RenderResponseSchema, ROUTES, TokenizeRequestSchema, TokenizeResponseSchema,
} from "./declare-serving-contracts";
import type { CompletionRequest, RenderRequest, TokenizeRequest } from "./declare-serving-contracts";

export function createOnnxServingClient(input: { origin: string; lease: string }) {
  const ask = (path: string, signal: AbortSignal, body?: object) => requestModelServer({
    origin: input.origin, path, signal, body, headers: { [ONNX_LEASE_HEADER]: input.lease },
  });
  return {
    async readiness(signal: AbortSignal) {
      return ReadinessSchema.parse(await ask(ROUTES.readiness, signal));
    },
    async render(request: RenderRequest, signal: AbortSignal) {
      return RenderResponseSchema.parse(await ask(ROUTES.render, signal, RenderRequestSchema.parse(request)));
    },
    async tokenize(request: TokenizeRequest, signal: AbortSignal) {
      return TokenizeResponseSchema.parse(await ask(ROUTES.tokenize, signal, TokenizeRequestSchema.parse(request)));
    },
    async complete(request: CompletionRequest, signal: AbortSignal) {
      return CompletionResponseSchema.parse(await ask(ROUTES.complete, signal, CompletionRequestSchema.parse(request)));
    },
  };
}
