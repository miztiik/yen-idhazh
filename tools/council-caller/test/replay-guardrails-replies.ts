/** Exercise chat transport contracts using historical verdict values, not live chat captures. */
import { z } from "zod";
import { GenerateModelCompletionResponseSchema, type GenerateModelCompletionRequest } from "@idhazh/llama-serving/contracts";

const Recording = z.strictObject({
  build: z.string(),
  model_sha256: z.string(),
  exchanges: z.array(z.strictObject({
    path: z.enum(["/apply-template", "/completions"]),
    request_sha256: z.string(),
    response: z.record(z.string(), z.unknown()),
  })),
});

const ChatRequest = z.object({
  messages: z.tuple([
    z.object({ role: z.literal("system"), content: z.string().min(1) }),
    z.object({ role: z.literal("user"), content: z.string().min(1) }),
  ]),
  model: z.string().min(1),
  stream: z.literal(false),
  max_tokens: z.literal(4),
  logprobs: z.literal(true),
  top_logprobs: z.literal(25),
  post_sampling_probs: z.literal(false),
  grammar: z.literal('root ::= " "? ("CLEAN" | "DERAILED" | "HIJACKED")'),
  chat_template_kwargs: z.object({ enable_thinking: z.literal(false) }),
});

export async function recordedGuardrails() {
  const recording = Recording.parse(await Bun.file(new URL("./guardrails-native-b12359.json", import.meta.url)).json());
  return { ...recording, exchanges: recording.exchanges.filter(exchange => exchange.path === "/completions") };
}

export type NativeRecording = Awaited<ReturnType<typeof recordedGuardrails>>;

export function replayGuardrailsReplies(recording: NativeRecording) {
  let position = 0;
  return {
    get count() { return position; },
    async complete(payload: GenerateModelCompletionRequest, signal?: AbortSignal) {
      signal?.throwIfAborted();
      ChatRequest.parse(payload);
      const exchange = recording.exchanges[position++];
      if (!exchange || ["prompt", "n_predict", "n_probs", "json_schema", "response_format"].some(key => key in payload)) {
        throw new Error(`Judge request ${position} differs from the chat boundary`);
      }
      const historical = structuredClone(exchange.response);
      return GenerateModelCompletionResponseSchema.parse({
        choices: [{
          message: { content: historical.content },
          logprobs: { content: historical.completion_probabilities },
        }],
        usage: { prompt_tokens: historical.tokens_evaluated, completion_tokens: historical.tokens_predicted },
      });
    },
  };
}
