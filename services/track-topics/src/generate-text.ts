/** How does the job-local llama server answer one schema-constrained request with thinking off? */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import type { GenerateModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import type { GenerationRecipe } from "./declare-topic-contracts";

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

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export async function createGenerator(root: string): Promise<{
  generate: Generate;
  model: Pick<GenerationRecipe, "model_id" | "preset_sha256" | "files_sha256">;
}> {
  const serving = createBoundServingClient({ root });
  const preset = await readServingPreset({ configRoot: join(root, "config") });
  const observation = requireMatchingModelObservation(preset, serving.binding.model_observation);
  const { chat_template_kwargs } = buildReasoningRequestFields({
    chatTemplateKwargs: preset.entry.chat_template_kwargs, thinking: false,
  });
  const model = {
    model_id: preset.entry.id,
    preset_sha256: preset.preset_sha256,
    files_sha256: sha256(JSON.stringify(observation.files.map(file => file.content_id))),
  };
  const generate: Generate = async input => {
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
  return { generate, model };
}
