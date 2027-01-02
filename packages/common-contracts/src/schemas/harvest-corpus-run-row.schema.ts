/** Which fields does one stored harvest-corpus-runs ledger row hold? */
import { z } from "zod";
import { corpusAgeCells } from "./corpus-age.schema";
import { CORPUS_VERSION, CorpusFaultReasonSchema } from "./corpus-vocabulary.schema";
import { CountSchema, MonthStampSchema, PositiveCountSchema, RunIdSchema } from "./primitives";
import { AccountingDaySchema, RecordedInstantSchema } from "./recorded-instant.schema";

const MonthSchema = MonthStampSchema
  .refine(value => AccountingDaySchema.safeParse(`${value}-01`).success, "Invalid UTC month");
const PercentSchema = z.int().min(0).max(100);
export const CORPUS_RECEIPT_VERSION = "2027-01-01" as const;

// The cells repeat the producer's observation minus its private git_sha: a stored row changes only with its own stamp.
const receiptSchema = z.strictObject({
  version: z.enum([CORPUS_VERSION, CORPUS_RECEIPT_VERSION]),
  run_id: RunIdSchema,
  attempt: PositiveCountSchema,
  digest_date: AccountingDaySchema,
  trigger: z.enum(["scheduled", "manual"]),
  observed_at_utc: RecordedInstantSchema,
  status: z.enum([
    "unchanged", "no_eligible_articles", "no_older_articles", "monthly_limit_reached",
    "no_input", "corpus_changed", "failed", "applied",
  ]),
  input_coverage: z.enum(["read", "partial", "unknown", "not_read"]),
  fault_reason: CorpusFaultReasonSchema.nullable().default(null),
  rows_before: CountSchema.nullable().default(null),
  rows_after: CountSchema.nullable().default(null),
  new_rows: CountSchema.nullable().default(null),
  evicted_rows: CountSchema.nullable().default(null),
  newest_captured_at: RecordedInstantSchema.nullable().default(null),
  stored_bytes: CountSchema.nullable().default(null),
  rotation_month: MonthSchema.nullable().default(null),
  capacity_rows: PositiveCountSchema.nullable().default(null),
  monthly_refresh_percent: PercentSchema.nullable().default(null),
  month_target_rows: CountSchema.nullable().default(null),
  month_replaced_after: CountSchema.nullable().default(null),
  observed_items: CountSchema.nullable().default(null),
  eligible_articles: CountSchema.nullable().default(null),
  invalid_items: CountSchema.nullable().default(null),
  fetch_failed_items: CountSchema.nullable().default(null),
  extract_failed_items: CountSchema.nullable().default(null),
  quality_rejected_items: CountSchema.nullable().default(null),
  truncated_candidates: CountSchema.nullable().default(null),
  ...corpusAgeCells,
  date: AccountingDaySchema,
}).meta({
  version: CORPUS_RECEIPT_VERSION,
  readCompatibility: "older stamps stay readable; a row without ages reads them as empty",
  changelog: [
    {
      version: CORPUS_RECEIPT_VERSION,
      change: "Add the corpus age in days at five points.",
      why: "The console shows how old the stored articles are.",
    },
    {
      version: CORPUS_VERSION,
      change: "Declare one receipt per harvest attempt.",
      why: "Keep each harvest outcome with its article counts.",
    },
  ],
});
export type CorpusReceiptRow = z.infer<typeof receiptSchema>;

export const corpusReceiptContract = { schema: receiptSchema, schemaVersion: CORPUS_RECEIPT_VERSION };
