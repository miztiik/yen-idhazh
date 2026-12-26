/** Which topic-quality settings may config/topic-quality.json declare? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const SETTINGS_VERSION = "2026-12-26" as const;
export const QUALITY_SETTINGS_FILE = "config/topic-quality.json";

const relativePath = z.string().min(1).refine(path =>
  !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes(".."), "Must be a repository-relative path");

// Kept apart from config/track-topics.json, whose version change makes the next run cluster topics again.
export const QualitySettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) })).min(1).max(5),
  /** Null turns the labelled replay off. */
  labelled_pairs: z.strictObject({ pairs_file: relativePath, verdicts_file: relativePath }).nullable(),
  /** Past UTC days of ledger rows the report compares against. */
  trend_days: z.int().positive().max(365),
}).refine(value => value.changelog[0]?.version === value.version, "The first changelog entry names this version");
export type QualitySettings = z.infer<typeof QualitySettingsSchema>;

export async function loadQualitySettings(root: string): Promise<QualitySettings> {
  return QualitySettingsSchema.parse(JSON.parse(await readFile(join(root, QUALITY_SETTINGS_FILE), "utf8")));
}
