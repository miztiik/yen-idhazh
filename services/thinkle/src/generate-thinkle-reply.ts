/** How does the leased llama server answer one Thinkle call, reasoning within its budget? */
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import type { GenerateModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { ReplyRefused } from "./declare-thinkle-contracts";
import type { ReplyTimings } from "./count-model-use";

export type ThinkleCall = ThinkleSettings["calls"]["pick"];

/** One call as a Thinkle step asks it, before the server's settings are added. */
export type ThinkleRequest = Readonly<{
  system: string;
  user: string;
  name: string;
  schema: Record<string, unknown>;
  call: ThinkleCall;
}>;

export type Generate = (input: ThinkleRequest & { signal: AbortSignal }) => Promise<string>;

type Entry = Awaited<ReturnType<typeof readServingPreset>>["entry"];
type ReplySettings = Pick<ThinkleSettings, "sampling" | "thinking_budget_message">;

/** The exact completion one call sends the model server. */
export function buildThinkleCompletion(
  input: ThinkleRequest, entry: Entry, settings: ReplySettings,
): GenerateModelCompletionRequest {
  const budget = input.call.thinking_tokens;
  // The model is told when its reasoning is cut, so it answers with its best draft.
  const cut = budget > 0 ? { reasoning_budget_message: settings.thinking_budget_message } : null;
  return {
    ...settings.sampling,
    model: entry.id,
    messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
    temperature: input.call.temperature,
    max_tokens: budget + input.call.answer_tokens
      + (cut === null ? 0 : Buffer.byteLength(`${cut.reasoning_budget_message}${entry.thinking_close ?? ""}`)),
    response_format: { type: "json_schema", json_schema: { name: input.name, strict: true, schema: input.schema as never } },
    ...buildReasoningRequestFields({
      chatTemplateKwargs: entry.chat_template_kwargs, thinking: budget > 0,
      budgetTokens: budget > 0 ? budget : undefined,
    }),
    ...cut,
  };
}

export async function createThinkleGenerator(
  root: string, settings: Pick<ThinkleSettings, "models_file" | "sampling" | "thinking_budget_message">,
  onReply: (timings: ReplyTimings | null | undefined) => void = () => {},
): Promise<Generate> {
  const serving = createBoundServingClient({ root });
  const preset = await readServingPreset({ configRoot: join(root, "config"), modelsFile: settings.models_file });
  requireMatchingModelObservation(preset, serving.binding.model_observation);
  return async input => {
    const budget = input.call.thinking_tokens;
    // The model is told when its reasoning is cut, so it answers with its best draft.
    const cut = budget > 0 ? { reasoning_budget_message: settings.thinking_budget_message } : null;
    const request: GenerateModelCompletionRequest = {
      ...settings.sampling,
      model: id,
      messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
      temperature: input.call.temperature,
      max_tokens: budget + input.call.answer_tokens
        + (cut === null ? 0 : Buffer.byteLength(`${cut.reasoning_budget_message}${thinking_close ?? ""}`)),
      response_format: {
        type: "json_schema", json_schema: { name: input.name, strict: true, schema: input.schema as never },
      },
      ...buildReasoningRequestFields({
        chatTemplateKwargs: templateKwargs, thinking: budget > 0, budgetTokens: budget > 0 ? budget : undefined,
      }),
      ...cut,
    };
    const reply = await serving.client.complete(request, input.signal);
    onReply(reply.timings);
    const choice = reply.choices[0]!;
    if (choice.finish_reason !== "stop") throw new ReplyRefused(`The reply stopped on ${choice.finish_reason ?? "nothing"}`);
    return choice.message.content ?? "";
  };
}
