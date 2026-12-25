/** Bind Digest's configured request policy to the exact model verified by the serving owner. */
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import type { createBoundServingClient, ServingBinding } from "@idhazh/llama-serving/binding";
import type { ServingReadiness } from "@idhazh/llama-serving/contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { decideDigestThinking } from "../../model-guardrails/src/decide-digest-thinking";

export type DigestServingClient = ReturnType<typeof createBoundServingClient>["client"];
export type DigestServing = {
  client: DigestServingClient;
  binding: Pick<ServingBinding, "model_observation" | "llama_cpp_release">;
};

export async function readDigestServingModel(input: {
  root: string;
  configRoot: string;
  binding: DigestServing["binding"];
  summarizerReasoning: SummarizerReasoning | undefined;
}) {
  const { root, configRoot, binding, summarizerReasoning } = input;
  const preset = await readServingPreset({ configRoot, authorityRoot: join(root, "config") });
  const observation = requireMatchingModelObservation(preset, binding.model_observation);
  const model = preset.entry;
  const primary = observation.files[0]!;
  if (primary.content_id.kind !== "sha256") throw new Error("Digest weights require an observed SHA-256");
  const thinkingEnabled = decideDigestThinking({
    summarizerReasoning, presetThinks: model.thinking_close !== null, modelsFile: preset.models_file,
  });
  return {
    observation,
    modelsFile: preset.models_file,
    presetSha256: observation.preset_sha256,
    modelId: observation.model_id,
    modelSha256: primary.content_id.digest,
    runtimeBuild: binding.llama_cpp_release.build,
    timeoutMs: preset.request_timeout_ms,
    sampling: model.sampling,
    cachePrompt: !Object.hasOwn(model.server, "--no-cache-prompt"),
    chatTemplateKwargs: buildReasoningRequestFields({
      chatTemplateKwargs: model.chat_template_kwargs, thinking: thinkingEnabled,
    }).chat_template_kwargs,
    thinkingEnabled,
    thinkingClose: thinkingEnabled ? model.thinking_close : null,
    reasoningDelimiters: model.reasoning_delimiters,
    server: model.server,
    quantisation: model.quantisation,
  };
}

export type DigestServingModel = Awaited<ReturnType<typeof readDigestServingModel>>;

export function requireDigestReadiness(runtime: DigestServingModel, ready: ServingReadiness): ServingReadiness {
  if (ready.model_id !== runtime.modelId || ready.weights_sha256 !== runtime.modelSha256
    || ready.preset_sha256 !== runtime.presetSha256 || ready.runtime_build !== runtime.runtimeBuild) {
    throw new Error("Digest serving readiness differs from the admitted model");
  }
  return ready;
}
