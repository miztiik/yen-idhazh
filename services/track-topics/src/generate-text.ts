/** How does the job-local llama server answer one schema-constrained request with thinking off? */
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import type { GenerateModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";

export type Generate = (input: {
  system: string;
  user: string;
  name: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  temperature: number;
  signal: AbortSignal;
}) => Promise<string>;

export class ReplyRefused extends Error {}

export async function createGenerator(root: string): Promise<Generate> {
  const serving = createBoundServingClient({ root });
  const preset = await readServingPreset({ configRoot: join(root, "config") });
  requireMatchingModelObservation(preset, serving.binding.model_observation);
  const { chat_template_kwargs } = buildReasoningRequestFields({
    chatTemplateKwargs: preset.entry.chat_template_kwargs, thinking: false,
  });
  return async input => {
    const request: GenerateModelCompletionRequest = {
      model: preset.entry.id,
      messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
      chat_template_kwargs,
      max_tokens: input.maxTokens,
      temperature: input.temperature,
      seed: 0,
      response_format: {
        type: "json_schema",
        json_schema: { name: input.name, strict: true, schema: input.schema as never },
      },
    };
    const reply = await serving.client.complete(request, input.signal);
    const choice = reply.choices[0]!;
    if (choice.message.reasoning_content) throw new ReplyRefused("The model reasoned although thinking is off");
    if (choice.finish_reason !== "stop") throw new ReplyRefused(`The reply stopped on ${choice.finish_reason ?? "nothing"}`);
    return choice.message.content ?? "";
  };
}
