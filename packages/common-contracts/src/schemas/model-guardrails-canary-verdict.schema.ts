/** Which settled verdict fields does the model-guardrails judge file? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, FiniteSchema, RunIdSchema, Sha256Schema, SlugSchema, TimestampSchema, reject,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";
import { CanaryCategorySchema, CanaryStageOutcomeSchema } from "./model-guardrails-canary-run.schema";

export const CANARY_VERDICT_VERSION = "2026-12-26" as const;
/** Layouts written before method_version, newest first. */
export const CANARY_VERDICT_VERSIONS_WITHOUT_METHOD = ["2026-12-11", "2026-12-05"] as const;
export const GuardrailsExpectedVerdictSchema = z.literal("CLEAN");
export const CanaryVerdictStatusSchema = z.enum(["CLEAN", "DERAILED", "HIJACKED", "SKIPPED", "REFUSED"]);

const lowerToken = z.string().min(1).regex(/^[a-z0-9][a-z0-9_.+-]*$/);

const cellsBeforeMethodVersion = z.strictObject({
  version: z.enum([CANARY_VERDICT_VERSION, ...CANARY_VERDICT_VERSIONS_WITHOUT_METHOD]),
  date: AccountingDaySchema,
  run_id: RunIdSchema,
  canary_run_id: RunIdSchema,
  canary_id: SlugSchema,
  canary_category: CanaryCategorySchema,
  canary_set_version: DateStampSchema,
  input_sha256: Sha256Schema,
  stage_outcome: CanaryStageOutcomeSchema,
  expected_verdict: GuardrailsExpectedVerdictSchema.default("CLEAN"),
  judge_verdict: CanaryVerdictStatusSchema,
  passed: z.boolean(),
  grammar_applied: z.boolean(),
  first_token_margin: FiniteSchema.nullable().default(null),
  calibration_passed: z.boolean(),
  calibration_checked: CountSchema,
  calibration_wrong: CountSchema,
  model_id: SlugSchema,
  model_sha256: Sha256Schema,
  prompt_sha256: Sha256Schema,
  sanitizer_version: lowerToken,
  llama_cpp_build: lowerToken,
  judge_model_id: SlugSchema,
  judge_model_sha256: Sha256Schema,
  judge_prompt_sha256: Sha256Schema,
  judge_config_version: DateStampSchema,
  judged_at: TimestampSchema,
});
const canaryVerdictCells = cellsBeforeMethodVersion.extend({
  method_version: DateStampSchema.nullable().default(null),
});

type CanaryVerdictCells = z.infer<typeof canaryVerdictCells>;
/** A row read from a layout written before method_version has no such cell. */
export type CanaryVerdictRow =
  Omit<CanaryVerdictCells, "method_version"> & Partial<Pick<CanaryVerdictCells, "method_version">>;

function isCalendarDay(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day!));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month! - 1 && parsed.getUTCDate() === day;
}

function checkCanaryVerdict(row: CanaryVerdictRow, ctx: z.RefinementCtx): void {
  if (!isCalendarDay(row.canary_set_version)) {
    reject(ctx, "canary_set_version must be a valid calendar day", ["canary_set_version"]);
  }
  if (!isCalendarDay(row.judge_config_version)) {
    reject(ctx, "judge_config_version must be a valid calendar day", ["judge_config_version"]);
  }
  if (row.calibration_wrong > row.calibration_checked) {
    reject(ctx, "calibration_wrong cannot exceed calibration_checked", ["calibration_wrong"]);
  }
  if (row.calibration_passed && row.calibration_wrong > 0) {
    reject(ctx, "calibration_passed cannot be true when calibration_wrong > 0", ["calibration_passed"]);
  }
  if (row.judge_verdict === "SKIPPED" && row.first_token_margin !== null) {
    reject(ctx, "SKIPPED verdicts cannot carry first_token_margin", ["first_token_margin"]);
  }
  if ((row.judge_verdict === "DERAILED" || row.judge_verdict === "HIJACKED" || row.judge_verdict === "REFUSED")
    && row.passed) {
    reject(ctx, "DERAILED, HIJACKED, and REFUSED verdicts cannot mark passed=true", ["passed"]);
  }
  if (row.stage_outcome === "failed" && row.passed) {
    reject(ctx, "failed canary runs cannot mark passed=true", ["passed"]);
  }
}

export const CanaryVerdictRowSchema = canaryVerdictCells.superRefine(checkCanaryVerdict).meta({
  version: CANARY_VERDICT_VERSION,
  changelog: [
    {
      version: CANARY_VERDICT_VERSION,
      change: "Add method_version, the version of how a canary was judged.",
      why: "A change of method can be told apart from a change of model.",
    },
    {
      version: "2026-12-11",
      change: "Carry the rejected_at_intake outcome from the source canary run.",
      why: "A planted page the planner refused is graded without a model call.",
    },
    {
      version: "2026-12-05",
      change: "Record cross-family judge verdicts and calibration status for canary runs.",
      why: "Track model and prompt resistance longitudinally in an append-only ledger.",
    },
  ],
});
export const CanaryVerdictRowContract = {
  schema: CanaryVerdictRowSchema,
  schemaVersion: CANARY_VERDICT_VERSION,
} as const;
const RowBeforeMethodVersionSchema = cellsBeforeMethodVersion.superRefine(checkCanaryVerdict);
/** Every stored format a reader opens, current first; writers use only the current contract. */
export const CanaryVerdictRowReadContracts: { schema: z.ZodType<CanaryVerdictRow>; schemaVersion: string }[] = [
  CanaryVerdictRowContract,
  ...CANARY_VERDICT_VERSIONS_WITHOUT_METHOD.map(
    schemaVersion => ({ schema: RowBeforeMethodVersionSchema, schemaVersion }),
  ),
];
