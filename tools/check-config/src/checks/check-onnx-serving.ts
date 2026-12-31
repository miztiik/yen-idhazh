/** Do the ONNX server's settings and every model build it offers keep their contracts, and is every named build offered? */
import { onnxModelFile, ServerOnnxModelSchema } from "@idhazh/common-contracts/config-files/onnx-model";
import { CanaryMatrixSettingsSchema, MATRIX_FILE } from "../../../../services/content-similarity-judge/src/declare-canary-matrix";
import { ServingSettingsSchema } from "../../../../services/serve-onnx/src/declare-serving-contracts";
import { type ConfigCheck, hold, requireThat } from "../declare-config-check";

const SETTINGS = "serve-onnx/settings.json";

export const onnxServingCheck: ConfigCheck = {
  name: "onnx serving",
  // The settings name the builds, so offering a model edits no code.
  async files(tree) {
    const settings = ServingSettingsSchema.safeParse(await tree.json(SETTINGS));
    return settings.success ? [SETTINGS, ...settings.data.models.map(onnxModelFile)] : [SETTINGS];
  },
  async run(tree) {
    const settings = await hold(tree, SETTINGS, ServingSettingsSchema);
    for (const id of settings.models) await hold(tree, onnxModelFile(id), ServerOnnxModelSchema);
    for (const model of (await hold(tree, MATRIX_FILE, CanaryMatrixSettingsSchema)).models) {
      if ("onnx_build" in model) {
        requireThat(settings.models.includes(model.onnx_build), MATRIX_FILE,
          `names ${model.onnx_build}, which ${SETTINGS} does not offer`);
      }
    }
  },
};
