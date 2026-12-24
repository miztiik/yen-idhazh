/** How is one admitted completion asked of the engine? */
import { ServingError } from "./declare-serving-contracts";
import type { CompletionRequest, CompletionResponse, SmallModel } from "./declare-serving-contracts";
import { readEngineStream } from "./read-engine-stream";

export function readEngineRefusal(status: number, body: string): ServingError {
  if (body.includes("ContextLimitReached")) return new ServingError("CONTEXT_EXCEEDED");
  return new ServingError(status >= 500 ? "BAD_REPLY" : "MODEL_REFUSED");
}

export async function completeWithEngine(input: {
  origin: string; model: SmallModel; request: CompletionRequest; maxReplyBytes: number; signal: AbortSignal;
}): Promise<CompletionResponse> {
  const { origin, model, request, maxReplyBytes, signal } = input;
  const started = performance.now();
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...request,
      reasoning_effort: model.reasoning_effort,
      stream: true,
      stream_options: { include_usage: true },
    }),
    signal,
    timeout: false,
  };
  let response: Response;
  try {
    response = await fetch(new URL("/v1/chat/completions", origin), init);
  } catch {
    signal.throwIfAborted();
    throw new ServingError("MODEL_UNREACHABLE");
  }
  if (!response.ok || response.body === null) throw readEngineRefusal(response.status, await response.text());
  return readEngineStream(response.body, {
    model: model.id, maxTokens: request.max_tokens, maxReplyBytes, started, now: () => performance.now(),
  });
}
