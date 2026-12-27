/** Which voice models can this service run, and which files and knobs does each voice need? */
import { z } from "zod";

export const MODEL_REGISTRY_VERSION = "2026-12-27T02:00";

// A file path inside a model repository. Request text never names a model file.
const RepoFileSchema = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/);
export const ModelIdSchema = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/);
export const VoiceIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const PhonemeDictionarySchema = z.enum(["gb", "us"]);
export type PhonemeDictionary = z.infer<typeof PhonemeDictionarySchema>;

const voiceCells = {
  gender: z.enum(["female", "male"]),
  accent: z.enum(["british", "american"]),
  // The misaki dictionary the voice was trained on, which is not always its accent.
  phonemes: PhonemeDictionarySchema,
};
const modelCells = {
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  revision: z.string().min(1),
  license: z.string().min(1),
  sample_rate: z.int().positive(),
  vocab_file: RepoFileSchema,
  max_phonemes: z.int().min(8).max(510),
  // A sentence with fewer phonemes is read with its neighbour.
  min_phonemes: z.int().min(0).max(510).optional(),
  default_voices: z.array(VoiceIdSchema).min(1),
};

const SentenceJoinSchema = z.strictObject({
  gap_scale: z.number().min(0).max(1),
  lead_keep_s: z.number().min(0).max(1),
});
export type SentenceJoin = z.infer<typeof SentenceJoinSchema>;

const SingleGraphVoiceSchema = z.strictObject({
  ...voiceCells,
  file: RepoFileSchema,
  speaker: z.int().nonnegative().optional(),
  // A Kokoro voice pack: one 256-number style vector for each phoneme count.
  style_file: RepoFileSchema.optional(),
  gain_db: z.number().min(-24).max(24).optional(),
  join: SentenceJoinSchema.optional(),
});
export type SingleGraphVoice = z.infer<typeof SingleGraphVoiceSchema>;

const GraphSchema = z.strictObject({ file: RepoFileSchema, data: RepoFileSchema });

export const SpeechModelSchema = z.discriminatedUnion("engine", [
  z.strictObject({
    ...modelCells,
    engine: z.literal("single-graph"),
    voices: z.record(VoiceIdSchema, SingleGraphVoiceSchema),
  }),
  z.strictObject({
    ...modelCells,
    engine: z.literal("nano"),
    graphs: z.strictObject({ text_encoder: GraphSchema, text_frames: GraphSchema, decoder: GraphSchema }),
    styles_file: RepoFileSchema,
    voices: z.record(VoiceIdSchema, z.strictObject(voiceCells)),
  }),
]);
export type SpeechModel = z.infer<typeof SpeechModelSchema>;

export const ModelRegistrySchema = z.strictObject({
  version: z.literal(MODEL_REGISTRY_VERSION),
  changelog: z.array(z.strictObject({ version: z.string(), change: z.string() })).min(1),
  models: z.record(ModelIdSchema, SpeechModelSchema),
}).superRefine((registry, context) => {
  for (const [id, model] of Object.entries(registry.models)) {
    for (const voice of model.default_voices) {
      if (!Object.hasOwn(model.voices, voice)) {
        context.addIssue({ code: "custom", path: ["models", id, "default_voices"], message: `voice ${voice} is not declared` });
      }
    }
  }
});
export type ModelRegistry = z.infer<typeof ModelRegistrySchema>;
