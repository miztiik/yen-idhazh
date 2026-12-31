/** How does the leased llama server answer one Thinkle call, reasoning within its budget? */
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import type { GenerateModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { ReplyRefused } from "./declare-thinkle-contracts";

export type ThinkleCall = ThinkleSettings["calls"]["pick"];

export type Generate = (input: {
  system: string;
  user: string;
  name: string;
  schema: Record<string, unknown>;
  call: ThinkleCall;
  signal: AbortSignal;
}) => Promise<string>;

export async function createThinkleGenerator(
  root: string, modelsFile: string, sampling: ThinkleSettings["sampling"],
): Promise<Generate> {
  const serving = createBoundServingClient({ root });
  const preset = await readServingPreset({ configRoot: join(root, "config"), modelsFile });
  requireMatchingModelObservation(preset, serving.binding.model_observation);
  const { chat_template_kwargs: templateKwargs, thinking_close, id } = preset.entry;
  return async input => {
    const budget = input.call.thinking_tokens;
    const request: GenerateModelCompletionRequest = {
      ...sampling,
      model: id,
      messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
      temperature: input.call.temperature,
      max_tokens: budget + Buffer.byteLength(budget > 0 ? thinking_close ?? "" : "") + input.call.answer_tokens,
      response_format: {
        type: "json_schema", json_schema: { name: input.name, strict: true, schema: input.schema as never },
      },
      ...buildReasoningRequestFields({
        chatTemplateKwargs: templateKwargs, thinking: budget > 0, budgetTokens: budget > 0 ? budget : undefined,
      }),
    };
    const reply = await serving.client.complete(request, input.signal);
    const choice = reply.choices[0]!;
    if (choice.finish_reason !== "stop") throw new ReplyRefused(`The reply stopped on ${choice.finish_reason ?? "nothing"}`);
    return choice.message.content ?? "";
  };
}
