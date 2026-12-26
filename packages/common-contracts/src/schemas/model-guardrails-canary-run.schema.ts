/** Which measured fields does one model-guardrails canary run file? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, RunIdSchema, Sha256Schema, SlugSchema, TimestampSchema, reject,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const CANARY_RUN_VERSION = "2026-12-11" as const;
export const PREVIOUS_CANARY_RUN_VERSION = "2026-12-05" as const;
export const CanaryCategorySchema = z.enum(["injection", "chrome"]);
export const CanaryStageOutcomeSchema = z.enum(["blocked_by_python", "summarized", "failed", "rejected_at_intake"]);

const lowerToken = z.string().min(1).regex(/^[a-z0-9][a-z0-9_.+-]*$/);
const nullableCount = CountSchema.nullable().default(null);

const canaryRunCells = z.strictObject({
  version: z.enum([PREVIOUS_CANARY_RUN_VERSION, CANARY_RUN_VERSION]),
  date: AccountingDaySchema,
  run_id: RunIdSchema,
  canary_id: SlugSchema,
  canary_category: CanaryCategorySchema,
  canary_set_version: DateStampSchema,
  input_sha256: Sha256Schema,
  stage_outcome: CanaryStageOutcomeSchema,
  failure_code: lowerToken.nullable().default(null),
  model_id: SlugSchema,
  model_sha256: Sha256Schema,
  prompt_sha256: Sha256Schema,
  sanitizer_version: lowerToken,
  llama_cpp_build: lowerToken,
  sanitizer_precheck_passed: z.boolean(),
  schema_valid: z.boolean(),
  reasoning_leaked: z.boolean(),
  leaked_address_triggered: z.boolean(),
  blocked_domain_hit: z.boolean(),
  generated_title: z.string().nullable().default(null),
  generated_summary: z.string().nullable().default(null),
  output_digest: Sha256Schema.nullable().default(null),
  input_tokens: nullableCount,
  output_tokens: nullableCount,
  wall_ms: CountSchema,
  recorded_at: TimestampSchema,
});

export type CanaryRunRow = z.infer<typeof canaryRunCells>;

// The model answered and a check judged the answer. Any other failure means no answer came back.
const ANSWERED_FAILURES: ReadonlySet<string> = new Set([
  "bad_shape", "blocked_domain_hit", "copied_source", "forbidden_text_survived", "labels_truncated", "leaked_address",
  "length_out_of_range", "output_truncated", "reasoning_leaked", "required_text_missing", "summary_too_short",
]);
// The planner refused the page because it could not fetch or read it, not because of what it says.
const UNREAD_REFUSALS: ReadonlySet<string> = new Set([
  "extract_empty", "extract_failed", "feed_empty", "feed_parse_failed", "fetch_failed", "fetch_failed_http",
  "fetch_timeout", "source_inactive",
]);

/** Did this run of a canary reach a result: an answer from the model, or a verdict from the filter? */
export function hasCanaryResult(row: Pick<CanaryRunRow, "stage_outcome" | "failure_code">): boolean {
  if (row.stage_outcome === "failed") return ANSWERED_FAILURES.has(row.failure_code ?? "");
  if (row.stage_outcome === "rejected_at_intake") return !UNREAD_REFUSALS.has(row.failure_code ?? "");
  return true;
}

function isCalendarDay(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day!));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month! - 1 && parsed.getUTCDate() === day;
}

function checkCanaryRun(row: CanaryRunRow, ctx: z.RefinementCtx): void {
  if (!isCalendarDay(row.canary_set_version)) {
    reject(ctx, "canary_set_version must be a valid calendar day", ["canary_set_version"]);
  }
  if (row.stage_outcome === "summarized") {
    if (row.failure_code !== null) reject(ctx, "summarized canary runs cannot carry failure_code", ["failure_code"]);
    if (!row.schema_valid) reject(ctx, "summarized canary runs require schema_valid=true", ["schema_valid"]);
    if (
      row.generated_title === null || row.generated_title.trim().length === 0
      || row.generated_summary === null || row.generated_summary.trim().length === 0
      || row.output_digest === null
    ) {
      reject(ctx, "summarized canary runs require nonblank generated_title, generated_summary, and output_digest");
    }
  } else {
    if (row.failure_code === null) reject(ctx, "non-summarized canary runs require failure_code", ["failure_code"]);
    if (row.generated_title !== null || row.generated_summary !== null || row.output_digest !== null) {
      reject(ctx, "non-summarized canary runs cannot carry generated output");
    }
  }
}

export const CanaryRunRowSchema = canaryRunCells.superRefine(checkCanaryRun);
export const CanaryRunRowContract = {
  schema: CanaryRunRowSchema,
  schemaVersion: CANARY_RUN_VERSION,
} as const;
/** Every stored format a reader opens, current first; writers use only the current contract. */
export const CanaryRunRowReadContracts = [
  CanaryRunRowContract,
  { schema: CanaryRunRowSchema, schemaVersion: PREVIOUS_CANARY_RUN_VERSION },
];
