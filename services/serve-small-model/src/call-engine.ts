/** How is one admitted completion asked of the engine? */
import { ServingError } from "./declare-serving-contracts";
import type { CompletionRequest, CompletionResponse, SmallModel } from "./declare-serving-contracts";
import { readEngineError, readEngineStream } from "./read-engine-stream";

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
      // Thinking stays off: thinking tokens carry no text, so the timings would charge them to prefill.
      reasoning_effort: "none",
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
  if (!response.ok || response.body === null) throw readEngineError(await response.text(), response.status);
  return readEngineStream(response.body, {
    model: model.id, maxTokens: request.max_tokens, maxReplyBytes, started, now: () => performance.now(),
  });
}
