/** What configured model and live context did the owned native server prove? */
import { z } from "zod";
import type { LlamaRuntimeRelease, ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import type { NativeModelLifetime } from "./own-native-model";

const Props = z.object({
  model_alias: z.string().min(1),
  model_path: z.string().min(1),
  build_info: z.string().optional(),
  default_generation_settings: z.object({ n_ctx: z.int().positive() }),
  total_slots: z.int().positive(),
  chat_template: z.string().min(1).nullish(),
});
const Models = z.object({ data: z.array(z.object({ id: z.string() })) });

export async function readServingReadiness(input: {
  model: NativeModelLifetime;
  observation: ModelObservation;
  release: LlamaRuntimeRelease;
  weights: string;
  timeoutMs: number;
  maxBytes: number;
}) {
  const { model, observation, release, weights, timeoutMs, maxBytes } = input;
  const propsBody = await model.read("/props", timeoutMs, maxBytes);
  const modelsBody = await model.read("/v1/models", timeoutMs, maxBytes);
  if (propsBody === null || modelsBody === null) throw new Error("Owned model did not supply readiness facts");
  const props = Props.parse(JSON.parse(propsBody));
  const { data: models } = Models.parse(JSON.parse(modelsBody));
  if (props.model_alias !== observation.model_id || props.model_path !== weights
    || !models.some(({ id }) => id === observation.model_id)) {
    throw new Error("Loaded model is not the selected observation");
  }
  if (props.build_info !== undefined && /(?:^|\s)(b\d+)(?=-|\s|$)/u.exec(props.build_info)?.[1] !== release.build) {
    throw new Error("Loaded runtime is not the selected release");
  }
  return {
    model_id: observation.model_id,
    preset_sha256: observation.preset_sha256,
    weights_sha256: observation.files[0].content_id.digest,
    runtime_build: release.build,
    context_tokens: props.default_generation_settings.n_ctx,
    slots: props.total_slots,
    chat_template: props.chat_template ?? null,
  };
}
