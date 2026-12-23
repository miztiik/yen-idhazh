/** Render and generate one strict summary through the admitted serving client. */
import type { GenerateModelCompletionRequest, RenderModelTemplateRequest } from "@idhazh/llama-serving/contracts";
import { SUMMARY_OUTPUT_SCHEMA, type ActiveModelRuntime } from "./load-model-runtime";
import type { GuardrailsModelClient } from "./read-bound-guardrails-model";
import { readChatCompletion } from "./read-chat-completion";

const ConstrainedSampling = new Set(["grammar", "grammar_lazy", "grammar_triggers", "response_format", "json_schema"]);

export async function requestGuardrailsSummary(input: {
  runtime: ActiveModelRuntime; client: GuardrailsModelClient; systemPrompt: string; userPrompt: string;
  seedOverride?: number; signal?: AbortSignal;
}) {
  const { runtime, client, signal } = input;
  const turns: RenderModelTemplateRequest = {
    messages: [
      { role: "system", content: input.systemPrompt },
      { role: "user", content: input.userPrompt },
    ],
    chat_template_kwargs: runtime.chatTemplateKwargs,
  };
  await client.render({ ...turns, add_generation_prompt: true }, signal);
  const sampling = Object.fromEntries(Object.entries(runtime.sampling).filter(([key]) => !ConstrainedSampling.has(key)));
  const request: GenerateModelCompletionRequest = {
    ...sampling, ...(input.seedOverride === undefined ? {} : { seed: input.seedOverride }),
    ...turns, model: runtime.modelId, stream: false, cache_prompt: runtime.cachePrompt,
    response_format: { type: "json_schema", json_schema: { name: "summary", strict: true, schema: SUMMARY_OUTPUT_SCHEMA } },
  };
  return readChatCompletion(await client.complete(request, signal));
}
