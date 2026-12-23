/** Which selected model and verified bytes can the Publisher record? */
import { z } from "zod";
import {
  LLAMA_SERVING_CONTRACT_VERSION, LlamaModelPresetSchema,
} from "@idhazh/common-contracts/schemas/llama-serving";
import { DigestRunModelRefSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import type { PipelineInputs } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { EvaluationModelRefSchema } from "@idhazh/common-contracts/schemas/similarity-judge-evaluation";

const PresetHeader = z.object({ version: z.iso.date().optional() });
const HistoricalPreset = z.object({ summarizer: z.object(EvaluationModelRefSchema.shape) });

export function resolveDigestRunRecordModel(input: {
  modelsFile: string;
  presetSha256: string;
  modelConfigJson: string;
  inputs: PipelineInputs | null;
}): z.output<typeof DigestRunModelRefSchema> {
  const raw: unknown = JSON.parse(input.modelConfigJson);
  const { version } = PresetHeader.parse(raw);
  const observation = input.inputs?.model_observation;
  if (observation === undefined && (version === undefined || version < LLAMA_SERVING_CONTRACT_VERSION)) {
    return HistoricalPreset.parse(raw).summarizer;
  }
  const { summarizer } = LlamaModelPresetSchema.parse(raw);
  if (observation === undefined && summarizer.companion_files.length > 0) {
    throw new Error("Digest preset companions require a verified Work model observation");
  }
  if (input.inputs != null && summarizer.quantisation !== input.inputs.quantisation) {
    throw new Error("Run record model differs from recorded Work inputs");
  }
  const sources = [summarizer, ...summarizer.companion_files];
  if (observation !== undefined && (
    observation.models_file !== input.modelsFile || observation.preset_sha256 !== input.presetSha256
    || observation.model_id !== summarizer.id || observation.files.length !== sources.length
    || observation.files.some((file, index) => file.repo !== sources[index]?.repo || file.file !== sources[index]?.file)
  )) {
    throw new Error("Verified Work model observation differs from the selected preset or its ordered files");
  }
  const weights = observation?.files[0];
  return DigestRunModelRefSchema.parse({
    id: summarizer.id,
    repo: summarizer.repo,
    file: summarizer.file,
    quantisation: summarizer.quantisation,
    hf_base_repo: summarizer.hf_base_repo,
    server: summarizer.server,
    sha256: weights?.content_id.digest ?? input.inputs?.model_sha256 ?? null,
    revision: weights?.revision ?? null,
    byte_count: weights?.byte_count ?? null,
    companion_files: observation?.files.slice(1).map((file, index) => ({
      ...file, flag: summarizer.companion_files[index]!.flag ?? null,
    })) ?? [],
  });
}
