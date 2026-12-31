/** Which model presets under config/models/ can a run select, and does every file naming one name one of them? */
import { LlamaModelPresetSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { z } from "zod";
import { CanaryMatrixSettingsSchema, MATRIX_FILE } from "../../../../services/content-similarity-judge/src/declare-canary-matrix";
import { ModelPresetSchema as LitertPresetSchema } from "../../../../services/serve-litert/src/declare-serving-contracts";
import { type ConfigCheck, hold, refuse, requireThat } from "../declare-config-check";

export const LLAMA_PRESETS = [
  "models/deepseek-v4-pro-qwen3.5-9b-q4km.json", "models/gemma-4-12b-it-qat-ud-q4-k-xl.json",
  "models/gemma-4-e4b-qat-no-draft.json", "models/gemma-4-e4b-qat.json", "models/ornith-1.5-9b-q4km.json",
  "models/ornith-1.5-9b-q4km-thinking.json",
  "models/ornith-1.5-9b-q5km.json", "models/qwen3.5-9b-kimi-k3-distilled-q4km.json",
  "models/qwen3.5-9b-q4km-thinking.json", "models/qwen3.5-9b-q4km.json",
  "models/qwen3.8-2b-bf16-distill.json", "models/qwen3.8-2b-q4km-distill.json",
  "models/qwen3.8-9b-q5km-distill.json",
] as const;
export const LITERT_PRESETS = ["models/gemma-4-e2b-it-litert.json", "models/qwen3-5-2b-int8-litert.json"] as const;

const CONTEXT_FLAGS = ["--ctx-size", "-c"] as const;
const DEFAULT_REPLY_TOKENS = 8192;
const Limit = z.int().min(1);

export function contextTokens(file: string, server: Readonly<Record<string, unknown>>): number {
  const spelled = CONTEXT_FLAGS.filter((flag) => Object.hasOwn(server, flag));
  if (spelled.length !== 1) refuse(file, `server needs exactly one of ${CONTEXT_FLAGS.join(" or ")}`);
  const value = Limit.safeParse(server[spelled[0]!]);
  return value.success ? value.data : refuse(file, `server ${spelled[0]} must be a positive integer`);
}

export function replyTokens(file: string, sampling: Readonly<Record<string, unknown>>): number {
  const value = Limit.safeParse(sampling.max_tokens ?? DEFAULT_REPLY_TOKENS);
  return value.success ? value.data : refuse(file, "sampling.max_tokens must be a positive integer");
}

const OptionalPointer = z.object({ models_file: z.string().optional() })
  .transform((judge) => judge.models_file === undefined ? [] : [judge.models_file]);
/** Every file that names a preset, and the preset names it gives. */
const PRESET_REFERENCES: Record<string, z.ZodType<string[]>> = {
  "idhazh.json": z.object({ models_file: z.string() }).transform((app) => [app.models_file]),
  "judges/content-similarity-judge.json": OptionalPointer,
  "judges/model-guardrails-judge.json": OptionalPointer,
  "curious-chat/settings.json": z.object({ evaluation: z.object({ judge_preset: z.string() }) })
    .transform((chat) => [chat.evaluation.judge_preset]),
  "small-model-tests.json": z.object({ presets: z.array(z.string()) }).transform((tests) => tests.presets),
  [MATRIX_FILE]: CanaryMatrixSettingsSchema.transform(study =>
    study.models.flatMap(model => "models_file" in model ? [model.models_file] : [])),
  "thinkle/settings.json": z.object({ models_file: z.string(), judge_models_file: z.string() })
    .transform((thinkle) => [thinkle.models_file, thinkle.judge_models_file]),
};

export const modelPresetCheck: ConfigCheck = {
  name: "model presets",
  files: () => [...LLAMA_PRESETS, ...LITERT_PRESETS],
  async run(tree) {
    for (const file of LLAMA_PRESETS) {
      const { summarizer } = await hold(tree, file, LlamaModelPresetSchema);
      contextTokens(file, summarizer.server);
      replyTokens(file, summarizer.sampling);
    }
    for (const file of LITERT_PRESETS) await hold(tree, file, LitertPresetSchema);
    const listed: readonly string[] = [...LLAMA_PRESETS, ...LITERT_PRESETS];
    for (const [file, references] of Object.entries(PRESET_REFERENCES)) {
      for (const preset of await hold(tree, file, references)) {
        requireThat(listed.includes(preset), file, `names ${preset}, which is not a committed model preset`);
      }
    }
  },
};
