/** How is the engine's event stream read into one reply and its timings? */
import { z } from "zod";
import { CompletionResponseSchema, ServingError } from "./declare-serving-contracts";
import type { CompletionResponse } from "./declare-serving-contracts";

const Count = z.int().nonnegative();
const EngineChunk = z.object({
  choices: z.array(z.object({
    delta: z.object({ content: z.string().nullish() }),
    finish_reason: z.enum(["stop", "length"]).nullish(),
  })),
  usage: z.object({
    prompt_tokens: Count,
    completion_tokens: Count,
    prompt_tokens_details: z.object({ cached_tokens: Count.optional() }).optional(),
  }).nullish(),
});

function readChunk(data: string) {
  try {
    return EngineChunk.parse(JSON.parse(data));
  } catch {
    throw new ServingError("BAD_REPLY");
  }
}

// A refused request's body and a stream's error event both quote the runtime's error.
export function readEngineError(detail: string, status: number): ServingError {
  if (detail.includes("ContextLimitReached")) return new ServingError("CONTEXT_EXCEEDED");
  return new ServingError(status >= 400 && status < 500 ? "MODEL_REFUSED" : "BAD_REPLY");
}

export async function readEngineStream(body: ReadableStream<Uint8Array>, input: {
  model: string; maxTokens: number; maxReplyBytes: number; started: number; now: () => number;
}): Promise<CompletionResponse> {
  const { model, maxTokens, maxReplyBytes, started, now } = input;
  const decoder = new TextDecoder();
  let pending = "";
  let bytes = 0;
  let content = "";
  let finish: "stop" | "length" | null = null;
  let usage: z.infer<typeof EngineChunk>["usage"] = null;
  let first: number | null = null;
  let last = started;
  let done = false;
  for await (const chunk of body) {
    const arrived = now();
    bytes += chunk.byteLength;
    if (bytes > maxReplyBytes) throw new ServingError("BAD_REPLY");
    pending += decoder.decode(chunk, { stream: true });
    const events = pending.split("\n\n");
    pending = events.pop()!;
    for (const event of events) {
      // The engine names only its error events, sent after it has already answered 200.
      if (event.startsWith("event:")) throw readEngineError(event, 200);
      if (!event.startsWith("data: ")) continue;
      const data = event.slice("data: ".length);
      if (data === "[DONE]") {
        done = true;
        continue;
      }
      const parsed = readChunk(data);
      const choice = parsed.choices[0];
      if (choice?.delta.content) {
        content += choice.delta.content;
        first ??= arrived;
        last = arrived;
      }
      finish = choice?.finish_reason ?? finish;
      usage = parsed.usage ?? usage;
    }
  }
  if (!done || finish === null || !usage) throw new ServingError("BAD_REPLY");

  const promptN = usage.prompt_tokens - (usage.prompt_tokens_details?.cached_tokens ?? 0);
  const completionN = usage.completion_tokens;
  const promptMs = (first ?? now()) - started;
  const predictedMs = first === null ? 0 : last - first;
  return CompletionResponseSchema.parse({
    model,
    choices: [{
      index: 0,
      // litert-lm 0.21 reports "stop" for output cut at max_tokens.
      finish_reason: completionN >= maxTokens ? "length" : finish,
      message: { role: "assistant", content },
    }],
    usage: {
      prompt_tokens: usage.prompt_tokens,
      completion_tokens: completionN,
      total_tokens: usage.prompt_tokens + completionN,
    },
    timings: {
      prompt_n: promptN,
      prompt_ms: promptMs,
      prompt_per_second: promptMs > 0 ? promptN * 1000 / promptMs : null,
      predicted_n: completionN,
      predicted_ms: predictedMs,
      // The first token arrives with prompt_ms, so the decode clock covers the other tokens.
      predicted_per_second: predictedMs > 0 && completionN > 1 ? (completionN - 1) * 1000 / predictedMs : null,
    },
  });
}
