/** Which operator knobs bound the speech service? */
import { z } from "zod";

export const SPEECH_SETTINGS_VERSION = "2026-12-27T01:00";

const AssessmentSchema = z.strictObject({
  recogniser_model: z.string().min(1),
  recogniser_revision: z.string().min(1),
  recogniser_dtype: z.enum(["fp32", "q8"]),
  naturalness_model: z.strictObject({ repo: z.string().min(1), revision: z.string().min(1), file: z.string().min(1) }),
  // Longer recordings are judged on their opening, which bounds the judge's time.
  naturalness_max_seconds: z.int().positive(),
  thresholds: z.strictObject({
    max_word_error_rate: z.number().min(0),
    min_naturalness: z.number().min(1).max(5),
    min_words_per_minute: z.number().positive(),
    max_words_per_minute: z.number().positive(),
    max_clipped_share: z.number().min(0).max(1),
    max_pause_s: z.number().positive(),
  }),
});

export const SpeechSettingsSchema = z.strictObject({
  version: z.literal(SPEECH_SETTINGS_VERSION),
  changelog: z.array(z.strictObject({ version: z.string(), change: z.string() })).min(1),
  models_file: z.string().min(1),
  cache_dir: z.string().min(1),
  hostname: z.enum(["127.0.0.1", "::1"]),
  port: z.int().min(0).max(65535),
  idle_timeout_seconds: z.int().positive().max(255),
  max_text_chars: z.int().positive(),
  max_body_bytes: z.int().positive(),
  body_read_timeout_ms: z.int().positive(),
  // 0 leaves the thread count to ONNX Runtime.
  threads: z.int().nonnegative(),
  silence_dbfs: z.number().negative(),
  assessment: AssessmentSchema,
});
export type SpeechSettings = z.infer<typeof SpeechSettingsSchema>;
