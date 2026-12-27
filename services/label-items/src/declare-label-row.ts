/** What is one human faithfulness label, as state/labels.csv keeps it? */
import { z } from "zod";
import {
  DateStampSchema, reject, RunIdSchema, Sha256Schema, SlugSchema, TimestampSchema, UrlSchema,
} from "@idhazh/common-contracts";
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import { EvalConfidenceBandSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { boundedText } from "./declare-reference-rows";

export const LABEL_ROW_VERSION = "2026-11-15";
export const LabelVerdictSchema = z.enum(["supported", "unsupported"]);
/** Why, in one closed word. Each names a defect with a different fix; `note` carries the misses. */
export const LabelTagSchema = z.enum([
  "none", "invented_fact", "wrong_number", "overstated", "wrong_subject", "not_the_article", "unjudgeable",
]);
export type LabelVerdict = z.infer<typeof LabelVerdictSchema>;
export type LabelTag = z.infer<typeof LabelTagSchema>;

/** Field order is the file's column order. */
export const LabelRowSchema = z.strictObject({
  version: z.literal(LABEL_ROW_VERSION).default(LABEL_ROW_VERSION),
  label_id: SlugSchema,
  draw_id: SlugSchema,
  url_key: Sha256Schema,
  source_url: UrlSchema,
  date: DateStampSchema,
  run_id: RunIdSchema,
  output_digest: Sha256Schema,
  summary_word_count: z.int().nonnegative(),
  source_seen_word_count: z.int().nonnegative(),
  scorer_version: z.string().min(1),
  hhem_at_label: z.number().min(0).max(1),
  band_at_label: EvalConfidenceBandSchema,
  verdict: LabelVerdictSchema,
  tag: LabelTagSchema,
  // Checked against evaluation.labellers: there is nowhere to put a model's verdict.
  labeller: SlugSchema,
  labelled_at: TimestampSchema,
  seconds_spent: z.int().min(1),
  note: boundedText(1, 500).nullable().default(null),
  extraction_suspect: z.boolean().nullable().default(null),
}).superRefine((row, ctx) => {
  if (row.verdict === "supported" && row.tag !== "none") reject(ctx, "a supported summary has no defect to tag", ["tag"]);
  if (row.verdict === "unsupported" && row.tag === "none") {
    reject(ctx, "an unsupported summary must name which defect it is", ["tag"]);
  }
}).meta({
  version: LABEL_ROW_VERSION,
  changelog: [
    { version: LABEL_ROW_VERSION, change: "Remove copied number and hedge measurements without changing human labels.", why: "Historical copies are discarded." },
    { version: "2026-08-24", change: "Earlier changes are in git history.", why: "A changelog says what moved lately." },
  ],
  readCompatibility: "the file header must match these columns before a row is appended",
});
export type LabelRow = z.infer<typeof LabelRowSchema>;

export const LABEL_COLUMNS = Object.keys(LabelRowSchema.shape) as (keyof LabelRow)[];

/** Every cell as the file spells it; an absent optional is an empty cell. */
export function labelCells(row: LabelRow): Record<string, string> {
  return Object.fromEntries(LABEL_COLUMNS.map(column => {
    const value = row[column];
    if (value === null) return [column, ""];
    if (typeof value === "boolean") return [column, value ? "True" : "False"];
    if (column === "hhem_at_label") return [column, pythonFloat(value as number)];
    return [column, String(value)];
  }));
}
