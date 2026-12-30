/** What does the comparison report read from its settings and from a person's rulings? */
import { Sha256Schema } from "@idhazh/common-contracts";
import { z } from "zod";

export const RULINGS_VERSION = "2026-12-29";
const REPORT_SETTINGS_VERSION = "2026-12-30";
const Positive = z.int().positive();
const Keyword = z.string().regex(/^[a-z0-9]+(?:[ '-][a-z0-9]+)*$/u);

/**
 * The settings live inside the frozen comparison input, whose digest covers them: keys keep this order, and an input
 * frozen with history_runs and reason_groups still reads. Nothing reads those two now.
 */
export const CanaryReportSettingsSchema = z.strictObject({
  history_runs: Positive.max(100).optional(),
  /** The most unruled pairs one render queues for ruling. */
  queue_limit: Positive.max(1000),
  /** The ruled pairs another judge must get right beyond the current one before it replaces it. */
  pick_margin: Positive,
  reason_groups: z.array(z.strictObject({ name: z.string().trim().min(1), words: z.array(Keyword).min(1) })).min(1).max(12)
    .optional(),
  /** Cases, by id or pair-key prefix, whose facts the text in a prompt copies; scores are shown with and without them. */
  prompt_mirrors: z.array(z.strictObject({
    case: z.string().regex(/^[a-z0-9][a-z0-9-]{7,127}$/u), prompt_text: z.string().trim().min(1).max(200),
  })).max(50).optional(),
}).meta({
  version: REPORT_SETTINGS_VERSION,
  changelog: [{ version: REPORT_SETTINGS_VERSION, change: "Name the cases a prompt copies.",
    why: "The report no longer keeps a history or groups reasons by keywords, so those two are optional and unread." }],
  readCompatibility: "Settings frozen with history_runs and reason_groups still read.",
});

export const RulingSchema = z.enum(["same", "different", "skip"]);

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

export type CanaryReportSettings = z.infer<typeof CanaryReportSettingsSchema>;
export type Ruling = z.infer<typeof RulingSchema>;
export type Rulings = z.infer<typeof RulingsSchema>;
