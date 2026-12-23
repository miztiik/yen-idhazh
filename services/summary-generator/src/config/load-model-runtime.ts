/** Bind the selected request controls to the model that the serving owner actually loaded. */
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { SummarizerReasoningSchema } from "@idhazh/common-contracts/summarizer-reasoning";
import {
  createBoundServingClient, readServingBinding, type ServingBinding,
} from "@idhazh/llama-serving/binding";
import type { GenerateModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingConfigFile, readServingPreset, type ServingPreset } from "@idhazh/llama-serving/settings";
import { generatorRepositoryRoot } from "./load-generator-config.js";
import { rejectModelRequestControls } from "../services/model-request.service.js";

const committedConfig = join(generatorRepositoryRoot, "config");
// Preserve the full-reply limit for presets that leave max_tokens unspecified.
const DEFAULT_REPLY_TOKENS = 8192;

export type CompletionClient = Pick<ReturnType<typeof createBoundServingClient>["client"], "complete">;
export type ModelRuntime = {
  request: Omit<GenerateModelCompletionRequest, "messages" | "response_format">;
  reasoning_delimiters: ServingPreset["entry"]["reasoning_delimiters"];
  observation: ServingBinding["model_observation"];
  model_process: ServingBinding["model_process"];
  native_origin: string;
};

export async function loadModelRuntime(
  binding: ServingBinding, configRoot = committedConfig, authorityRoot = committedConfig,
): Promise<ModelRuntime> {
  const [preset, { json }] = await Promise.all([
    readServingPreset({ configRoot, authorityRoot, modelsFile: binding.model_observation.models_file }),
    readServingConfigFile(authorityRoot, "idhazh.json"),
  ]);
  const reasoning = SummarizerReasoningSchema.optional().parse(
    typeof json === "object" && json !== null && "summarizer_reasoning" in json ? json.summarizer_reasoning : undefined,
  );
  const observation = requireMatchingModelObservation(preset, binding.model_observation);
  const { entry } = preset;
  rejectModelRequestControls(entry.sampling);
  const presetThinks = entry.thinking_close !== null;
  if (reasoning?.mode === "on" && !presetThinks) {
    throw new Error("summarizer_reasoning is on, but the selected preset declares no thinking_close");
  }
  const template = buildReasoningRequestFields({
    chatTemplateKwargs: entry.chat_template_kwargs, thinking: reasoning?.mode === "off" ? false : presetThinks,
  });
  return {
    request: {
      max_tokens: DEFAULT_REPLY_TOKENS,
      ...entry.sampling,
      model: observation.model_id,
      stream: false,
      ...template,
    },
    reasoning_delimiters: entry.reasoning_delimiters,
    model_process: binding.model_process,
    observation,
    // Kept only for the legacy caller's assertion and private audit, not for requests.
    native_origin: preset.native.url,
  };
}

export { createBoundServingClient, readServingBinding };
