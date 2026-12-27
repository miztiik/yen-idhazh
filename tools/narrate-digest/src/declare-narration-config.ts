/** What may the narrator's settings, its news-reading cases and the taxonomy's sections hold? */
import { z } from "zod";

export const NARRATION_VERSION = "2026-12-27";

const version = z.literal(NARRATION_VERSION);
const changelog = z.array(z.strictObject({ version: z.string(), change: z.string() })).min(1);

export const NarrationSettingsSchema = z.strictObject({
  version,
  changelog,
  digest_root: z.string().min(1),
  taxonomy_file: z.string().min(1),
  news_reading_file: z.string().min(1),
  // How many days back from today (UTC) to look for a published digest.
  lookback_days: z.int().positive().max(31),
  clip_gap_s: z.number().min(0).max(10),
  speed: z.number().min(0.5).max(2),
});
export type NarrationSettings = z.infer<typeof NarrationSettingsSchema>;

export const NewsReadingCasesSchema = z.strictObject({
  version,
  changelog,
  cases: z.array(z.strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    category: z.string().regex(/^[a-z-]+$/),
    text: z.string().min(1),
    spoken_forms: z.array(z.string().min(1)).min(1),
  })).min(1),
});
export type NewsReadingCase = z.infer<typeof NewsReadingCasesSchema>["cases"][number];

export const SectionsSchema = z.object({
  sections: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]+$/), display_name: z.string(), status: z.string() })),
});
export type Section = z.infer<typeof SectionsSchema>["sections"][number];
