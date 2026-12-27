/** Which settings bound the labelling API's own listener? */
import { z } from "zod";

export const LABEL_SETTINGS_VERSION = "2026-12-27";
export const LABEL_SETTINGS_PATH = "config/label-items.json";

export const LabelSettingsSchema = z.strictObject({
  version: z.literal(LABEL_SETTINGS_VERSION),
  changelog: z.array(z.strictObject({ version: z.string(), change: z.string() })).min(1),
  hostname: z.enum(["127.0.0.1", "::1"]),
  port: z.int().min(0).max(65535),
  idle_timeout_seconds: z.int().positive().max(255),
  max_body_bytes: z.int().positive(),
  body_read_timeout_ms: z.int().positive(),
});
export type LabelSettings = z.infer<typeof LabelSettingsSchema>;
