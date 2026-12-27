/** Which operator knobs bound the speech service? */
import { z } from "zod";

export const SPEECH_SETTINGS_VERSION = "2026-12-27";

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
});
export type SpeechSettings = z.infer<typeof SpeechSettingsSchema>;
