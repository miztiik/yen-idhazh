/** What can a caller send to the speech API, and what comes back? */
import { z } from "zod";
import { ModelIdSchema, VoiceIdSchema } from "./declare-model-registry";

export const SPEECH_API_VERSION = "2026-12-27";
export const HEALTH_PATH = `/api/${SPEECH_API_VERSION}/get-speech-health`;
export const MODELS_PATH = `/api/${SPEECH_API_VERSION}/get-speech-models`;
export const SYNTHESIZE_PATH = `/api/${SPEECH_API_VERSION}/synthesize-speech`;

const version = z.literal(SPEECH_API_VERSION);
const engine = z.enum(["single-graph", "nano"]);
const voice = z.strictObject({ id: VoiceIdSchema, gender: z.enum(["female", "male"]), accent: z.enum(["british", "american"]) });
const count = z.int().nonnegative();
const measure = z.number().nonnegative();

export function declareSynthesizeRequest(maxTextChars: number) {
  return z.strictObject({
    model: ModelIdSchema,
    voice: VoiceIdSchema,
    text: z.string().trim().min(1).max(maxTextChars),
    speed: z.number().min(0.5).max(2).default(1),
    // Only models that draw noise use it; the same seed gives the same audio.
    seed: z.int().nonnegative().default(0),
  });
}
export type SynthesizeRequest = z.infer<ReturnType<typeof declareSynthesizeRequest>>;

export const SignalMetricsSchema = z.strictObject({
  duration_s: measure,
  peak_dbfs: z.number(),
  rms_dbfs: z.number(),
  clipped_share: measure.max(1),
  silence_share: measure.max(1),
  longest_pause_s: measure,
});

export const SynthesisMetricsSchema = z.strictObject({
  characters: count,
  words: count,
  phonemes: count,
  chunks: count,
  // Words no dictionary held, pronounced by guesswork.
  guessed_words: z.array(z.string()),
  // 0 when the model was already loaded.
  model_load_ms: measure,
  phonemize_ms: measure,
  synthesis_ms: measure,
  first_chunk_ms: measure,
  total_ms: measure,
  // Audio seconds per second of work, model loading aside.
  times_faster_than_real_time: measure,
  words_per_minute: measure,
  signal: SignalMetricsSchema,
});
export type SynthesisMetrics = z.infer<typeof SynthesisMetricsSchema>;

export const SynthesizeResponseSchema = z.strictObject({
  version,
  model: z.strictObject({
    id: ModelIdSchema, repo: z.string(), commit: z.string(), license: z.string(), engine, bytes: count,
  }),
  voice,
  speed: z.number(),
  audio: z.strictObject({ format: z.literal("wav"), sample_rate: z.int().positive(), base64: z.string().min(1) }),
  metrics: SynthesisMetricsSchema,
});
export type SynthesizeResponse = z.infer<typeof SynthesizeResponseSchema>;

export const SpeechModelsResponseSchema = z.strictObject({
  version,
  models: z.array(z.strictObject({
    id: ModelIdSchema, repo: z.string(), revision: z.string(), license: z.string(), engine,
    default_voices: z.array(VoiceIdSchema), voices: z.array(voice),
  })),
});
export type SpeechModelsResponse = z.infer<typeof SpeechModelsResponseSchema>;

export const SpeechHealthSchema = z.strictObject({ version, status: z.literal("ok"), loaded_model: ModelIdSchema.nullable() });

export const SpeechRefusalSchema = z.strictObject({
  version,
  code: z.enum([
    "INVALID_REQUEST", "BODY_TOO_LARGE", "NOT_FOUND", "UNKNOWN_MODEL", "UNKNOWN_VOICE", "NOTHING_TO_SAY",
    "SYNTHESIS_FAILED",
  ]),
});
export type SpeechRefusalCode = z.infer<typeof SpeechRefusalSchema>["code"];

export class SpeechRefusal extends Error {
  constructor(readonly code: SpeechRefusalCode) {
    super(code);
  }
}
