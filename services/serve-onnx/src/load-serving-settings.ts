/** Which committed server settings and model build does one launch use? */
import { OnnxModelSchema, onnxModelFile } from "@idhazh/common-contracts/config-files/onnx-model";
import type { ServerOnnxModel } from "@idhazh/common-contracts/config-files/onnx-model";
import { join } from "node:path";
import { ServingSettingsSchema } from "./declare-serving-contracts";
import type { ServingSettings } from "./declare-serving-contracts";

export async function loadServingSettings(root: string): Promise<ServingSettings> {
  return ServingSettingsSchema.parse(await Bun.file(join(root, "config", "serve-onnx", "settings.json")).json());
}

/** Only a build the settings list, so no request or argument names a file. */
export async function loadServerModel(root: string, settings: ServingSettings, id: string): Promise<ServerOnnxModel> {
  if (!settings.models.includes(id)) throw new Error(`config/serve-onnx/settings.json does not list the model ${id}`);
  const file = onnxModelFile(id);
  const model = OnnxModelSchema.parse(await Bun.file(join(root, "config", file)).json());
  if (model.device !== "cpu") throw new Error(`config/${file}: this server runs CPU builds`);
  return model;
}
