/** Bind the selected judge's committed preset bytes and permitted native overrides. */
import { isDeepStrictEqual } from "node:util";
import { SelectedModelSchema } from "@idhazh/common-contracts";
import type { CouncilSelectedJudge } from "@idhazh/common-contracts";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { applyJudgeServerOverrides } from "@idhazh/model-guardrails/judge-server-overrides";
import type { CouncilRoster } from "./read-council-roster";

const ModelSourceSchema = SelectedModelSchema.pick({ models_file: true, server_overrides: true });
export type SelectedCouncilModel = Extract<NonNullable<CouncilSelectedJudge["model"]>, { model_observation: unknown }>;

const modelSource = (raw: Record<string, unknown>) => ModelSourceSchema.parse({
  models_file: raw.models_file, server_overrides: raw.server_overrides,
});

export async function bindCouncilModel(configRoot: string, declared: ReturnType<CouncilRoster["declaration"]>) {
  const { raw, runs_model } = declared;
  if (!runs_model) {
    if (Object.hasOwn(raw, "models_file") || Object.hasOwn(raw, "server_overrides")) {
      throw new Error("A model-free Council judge cannot select a preset or override");
    }
    return null;
  }
  const { models_file, server_overrides } = modelSource(raw);
  const preset = await readServingPreset({ configRoot, modelsFile: models_file });
  const { entry } = preset;
  const server = applyJudgeServerOverrides(entry, server_overrides);
  const selected = { models_file, server_overrides, preset_sha256: preset.preset_sha256, model_id: entry.id };
  return { selected, preset, server };
}

export async function verifyCouncilModel(configRoot: string, roster: CouncilRoster, judge: CouncilSelectedJudge) {
  const declared = roster.declaration(judge.tenant);
  if (judge.model !== null && !("model_observation" in judge.model)) {
    // A completed legacy cell need not match the bytes of a preset rewritten for observed serving.
    if (!declared.runs_model || !isDeepStrictEqual(modelSource(judge.model), modelSource(declared.raw))) {
      throw new Error("Historical model selection differs from the declared judge");
    }
    return null;
  }
  const bound = await bindCouncilModel(configRoot, declared);
  if (bound === null || judge.model === null) {
    if (bound === null && judge.model === null) return null;
    throw new Error("Selected model differs from its committed preset or server overrides");
  }
  const { models_file, server_overrides, preset_sha256, model_id } = judge.model;
  if (!isDeepStrictEqual(bound.selected, { models_file, server_overrides, preset_sha256, model_id })) {
    throw new Error("Selected model differs from its committed preset or server overrides");
  }
  const observation = judge.model.model_observation;
  return { ...bound, observation: observation === null ? null : requireMatchingModelObservation(bound.preset, observation) };
}
