/** How does the engine process's answer read as one llama-serving-shaped reply or failure? */
import type { EngineAnswer, FailedAnswer } from "./declare-engine-messages";
import { CompletionResponseSchema, ServingError } from "./declare-serving-contracts";
import type { CompletionResponse } from "./declare-serving-contracts";

const INVALID_ARGUMENT = 3;

export function readEngineFailure({ status, message }: FailedAnswer): ServingError {
  if (message.includes("ContextLimitReached")) return new ServingError("CONTEXT_EXCEEDED");
  // A schema the constraint engine cannot compile is the caller's mistake, though the library calls it internal.
  const refused = status === INVALID_ARGUMENT || message.includes("Failed to create LLGuidance constraint");
  return new ServingError(refused ? "MODEL_REFUSED" : "BAD_REPLY");
}

export function readEngineAnswer(answer: EngineAnswer, input: {
  model: string; maxTokens: number; maxReplyBytes: number;
}): CompletionResponse {
  if (answer.type === "failed") throw readEngineFailure(answer);
  if (answer.type !== "generated" || Buffer.byteLength(answer.content) > input.maxReplyBytes) {
    throw new ServingError("BAD_REPLY");
  }
  const { prefill_tokens: promptN, completion_tokens: predictedN, decode_tokens_per_second: rate } = answer;
  // The library times decoding; everything before the second token is the wait for the first text.
  const predictedMs = predictedN > 1 && rate > 0 ? (predictedN - 1) * 1000 / rate : 0;
  const promptMs = Math.max(0, answer.elapsed_ms - predictedMs);
  const promptTokens = promptN + answer.cached_tokens;
  return CompletionResponseSchema.parse({
    model: input.model,
    choices: [{
      index: 0,
      // The library says stop when output reaches max_tokens, and max_tokens only when the context fills.
      finish_reason: answer.finish_reason === "max_tokens" || predictedN >= input.maxTokens ? "length" : "stop",
      message: { role: "assistant", content: answer.content },
    }],
    usage: { prompt_tokens: promptTokens, completion_tokens: predictedN, total_tokens: promptTokens + predictedN },
    timings: {
      prompt_n: promptN,
      prompt_ms: promptMs,
      prompt_per_second: promptMs > 0 ? promptN * 1000 / promptMs : null,
      predicted_n: predictedN,
      predicted_ms: predictedMs,
      predicted_per_second: predictedMs > 0 ? rate : null,
    },
  });
}
