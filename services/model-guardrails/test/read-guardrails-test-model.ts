/** Give reasoning tests a bounded model observation without any model or metadata traffic. */
import { LLAMA_SERVING_CONTRACT_VERSION, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { guardrailsModelReading } from "../src/read-bound-guardrails-model";

export async function readGuardrailsTestObservation(configRoot: string, modelsFile: string) {
  const preset = await readServingPreset({ configRoot, modelsFile });
  const observation = ModelObservationSchema.parse({
    version: LLAMA_SERVING_CONTRACT_VERSION, models_file: modelsFile,
    model_id: preset.entry.id, preset_sha256: preset.preset_sha256,
    files: preset.files.map(file => ({ ...file, revision: "a".repeat(40), byte_count: 1,
      content_id: { kind: "sha256", digest: "b".repeat(64) } })),
  });
  return { preset, observation };
}

export async function readGuardrailsTestModel(configRoot: string, modelsFile: string, setting?: SummarizerReasoning) {
  const { preset, observation } = await readGuardrailsTestObservation(configRoot, modelsFile);
  return guardrailsModelReading(preset, observation, setting);
}
