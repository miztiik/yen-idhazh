/** What does the comparison report read from its settings and a person's rulings, and keep about past renders? */
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const RULINGS_VERSION = "2026-12-29";
export const REPORT_INDEX_VERSION = "2026-12-29";
export const REPORT_FILE_PATTERN = /^report-\d{8}T\d{9}Z-[a-z0-9-]+\.html$/u;
const Count = z.int().nonnegative();
const Positive = z.int().positive();
const Keyword = z.string().regex(/^[a-z0-9]+(?:[ '-][a-z0-9]+)*$/u);

export const CanaryReportSettingsSchema = z.strictObject({
  history_runs: Positive.max(100),
  /** The most pairs each ruling-queue group holds; `dissent_min` other judges against the current one is its group. */
  queue: z.strictObject({
    current_against_rest: Count, other_split: Count, unanimous_against_fold: Count, unanimous_other: Count,
    dissent_min: Positive,
  }),
  /** The ruled pairs another judge must get right beyond the current one before it replaces it. */
  pick_margin: Positive,
  /** A NO reason joins the first group holding one of its words; the rest are "other". */
  reason_groups: z.array(z.strictObject({ name: z.string().trim().min(1), words: z.array(Keyword).min(1) })).min(1).max(12),
});

export const RulingSchema = z.enum(["same", "different", "skip"]);
/** Only same or different states a truth; skip records that the person moved on. */
export const isDecided = (ruling: z.infer<typeof RulingSchema> | null | undefined): ruling is "same" | "different" =>
  ruling === "same" || ruling === "different";

/** A person's blind rulings, written by the report page and read back by name. */
export const RulingsSchema = z.strictObject({
  version: z.literal(RULINGS_VERSION),
  rulings: z.array(z.strictObject({ pair_key: Sha256Schema, ruling: RulingSchema })),
}).refine(file => new Set(file.rulings.map(one => one.pair_key)).size === file.rulings.length, "Rule each pair once")
  .meta({
    version: RULINGS_VERSION,
    changelog: [{ version: RULINGS_VERSION, change: "Record a person's same, different or skip on a pair key." }],
    readCompatibility: "Current rulings only.",
  });

export const ReportRunSchema = z.strictObject({
  rendered_at: z.iso.datetime(),
  report_file: z.string().regex(REPORT_FILE_PATTERN),
  run_ids: z.array(z.string().regex(/^[1-9]\d*$/u)),
  readings_done: Count, readings_total: Count,
  ruled: Count, queued: Count,
  pick: SlugSchema, provisional: z.boolean(),
  judges: z.array(z.strictObject({ key: SlugSchema, known_right: Count, ruled_right: Count, ruled_read: Count })),
});

export const ReportIndexSchema = z.strictObject({
  version: z.literal(REPORT_INDEX_VERSION),
  runs: z.array(ReportRunSchema).max(100),
}).meta({
  version: REPORT_INDEX_VERSION,
  changelog: [{ version: REPORT_INDEX_VERSION, change: "Keep the summaries of the latest report renders." }],
  readCompatibility: "Current report index only.",
});

export type CanaryReportSettings = z.infer<typeof CanaryReportSettingsSchema>;
export type Ruling = z.infer<typeof RulingSchema>;
export type Rulings = z.infer<typeof RulingsSchema>;
export type ReportRun = z.infer<typeof ReportRunSchema>;
export type ReportIndex = z.infer<typeof ReportIndexSchema>;
