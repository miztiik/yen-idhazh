/** How does a caller ask the running server for one completion? */
import { requestModelServer } from "@idhazh/serve-model-completions/client";
import { CompletionRequestSchema, CompletionResponseSchema, ROUTES } from "./declare-serving-contracts";
import type { CompletionRequest, CompletionResponse } from "./declare-serving-contracts";

export async function requestCompletion(origin: string, request: CompletionRequest, signal: AbortSignal): Promise<CompletionResponse> {
  const body = CompletionRequestSchema.parse(request);
  return CompletionResponseSchema.parse(await requestModelServer({ origin, path: ROUTES.complete, body, signal }));
}
