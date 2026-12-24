/** Which committed server settings and model preset does one launch use? */
import { join } from "node:path";
import { ModelPresetSchema, ServingSettingsSchema } from "./declare-serving-contracts";
import type { ServingSettings, SmallModel } from "./declare-serving-contracts";

const PRESET_PATH = /^models\/[A-Za-z0-9][\w.-]*\.json$/;

export async function loadServingSettings(root: string): Promise<ServingSettings> {
  return ServingSettingsSchema.parse(await Bun.file(join(root, "config", "serve-small-model.json")).json());
}

export async function loadModelPreset(root: string, preset: string): Promise<SmallModel> {
  if (!PRESET_PATH.test(preset)) throw new Error("A model preset is named models/<file>.json under config/");
  return ModelPresetSchema.parse(await Bun.file(join(root, "config", preset)).json()).small_model;
}
