/** Bind guardrails requests and attribution to the verified model selected by the job. */
import { join } from "node:path";
import type { PreparedCellStartup } from "@idhazh/common-contracts";
import type { ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import type {
  GenerateModelCompletionRequest, GenerateModelCompletionResponse, ReadModelSlotsResponse,
  RenderModelTemplateRequest, RenderModelTemplateResponse,
} from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset, type ServingPreset } from "@idhazh/llama-serving/settings";
import { PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { decideDigestThinking } from "./decide-digest-thinking";
import type { ActiveModelRuntime } from "./load-model-runtime";

type BoundServing = ReturnType<typeof createBoundServingClient>;
export type GuardrailsModelClient = {
  render: (request: RenderModelTemplateRequest, signal?: AbortSignal) => Promise<RenderModelTemplateResponse>;
  complete: (request: GenerateModelCompletionRequest, signal?: AbortSignal) => Promise<GenerateModelCompletionResponse>;
  slots?: (signal: AbortSignal) => Promise<ReadModelSlotsResponse>;
};

async function verifiedReadiness(serving: BoundServing, preset: ServingPreset) {
  const { model_observation: observation, llama_cpp_release: release } = serving.binding;
  requireMatchingModelObservation(preset, observation);
  const ready = await serving.client.readiness();
  if (ready.model_id !== observation.model_id || ready.preset_sha256 !== observation.preset_sha256
    || ready.weights_sha256 !== observation.files[0].content_id.digest || ready.runtime_build !== release.build) {
    throw new PreparedWorkRefused("Serving readiness differs from the admitted model");
  }
  return ready;
}

export async function requirePreparedServing(root: string, model: PreparedCellStartup["model"], serving: BoundServing) {
  const preset = await readServingPreset({ configRoot: join(root, "config"), modelsFile: model.models_file });
  const ready = await verifiedReadiness(serving, preset);
  if (ready.model_id !== model.model_id || ready.preset_sha256 !== model.preset_sha256
    || ready.weights_sha256 !== model.weights_sha256) {
    throw new PreparedWorkRefused("Prepared work differs from the verified model");
  }
  return serving.client;
}

export function guardrailsModelReading(
  preset: ServingPreset, observation: ModelObservation, summarizerReasoning?: SummarizerReasoning,
): ActiveModelRuntime {
  const { entry, models_file: modelsFile } = preset;
  const checked = requireMatchingModelObservation(preset, observation);
  const thinkingEnabled = decideDigestThinking({
    summarizerReasoning, presetThinks: entry.thinking_close !== null, modelsFile,
  });
  const { chat_template_kwargs: chatTemplateKwargs } = buildReasoningRequestFields({
    chatTemplateKwargs: entry.chat_template_kwargs, thinking: thinkingEnabled,
  });
  return {
    modelsFile, modelId: entry.id, modelSha256: checked.files[0].content_id.digest, baseUrl: preset.native.url,
    timeoutMs: preset.request_timeout_ms, sampling: entry.sampling,
    cachePrompt: Object.hasOwn(entry.server, "--cache-prompt") && entry.server["--cache-prompt"] !== false,
    chatTemplateKwargs, thinkingEnabled, reasoningDelimiters: entry.reasoning_delimiters,
  };
}

export async function readBoundGuardrailsModel(input: {
  root: string; configRoot: string; modelsFile?: string | undefined; summarizerReasoning?: SummarizerReasoning | undefined;
  binding: Parameters<typeof createBoundServingClient>[0];
}) {
  const preset = await readServingPreset({
    configRoot: input.configRoot, authorityRoot: join(input.root, "config"), modelsFile: input.modelsFile,
  });
  const serving = createBoundServingClient(input.binding);
  const ready = await verifiedReadiness(serving, preset);
  const runtime = guardrailsModelReading(preset, serving.binding.model_observation, input.summarizerReasoning);
  const client: GuardrailsModelClient = {
    render: serving.client.render, complete: serving.client.complete,
    slots: signal => createBoundServingClient({ ...input.binding, signal }).client.slots(),
  };
  return { runtime, client, build: ready.runtime_build };
}
