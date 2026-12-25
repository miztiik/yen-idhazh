/** How does a caller ask the running server for one completion? */
import { CompletionRequestSchema, CompletionResponseSchema, FailureSchema, ROUTES, ServingError } from "./declare-serving-contracts";
import type { CompletionRequest, CompletionResponse } from "./declare-serving-contracts";

export async function requestCompletion(origin: string, request: CompletionRequest, signal: AbortSignal): Promise<CompletionResponse> {
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(CompletionRequestSchema.parse(request)),
    signal,
    timeout: false,
  };
  const response = await fetch(new URL(ROUTES.complete, origin), init);
  const body: unknown = await response.json();
  if (response.ok) return CompletionResponseSchema.parse(body);
  throw new ServingError(FailureSchema.parse(body).code);
}
