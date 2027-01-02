/** Which measured fields does one model-guardrails canary run file? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, RunIdSchema, Sha256Schema, SlugSchema, TimestampSchema, reject,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const CANARY_RUN_VERSION = "2026-12-27" as const;
/** The layout written after method_version and before injection_breached. */
export const CANARY_RUN_VERSION_WITHOUT_BREACH = "2026-12-26" as const;
/** Layouts written before method_version, newest first. */
export const CANARY_RUN_VERSIONS_WITHOUT_METHOD = ["2026-12-11", "2026-12-05"] as const;
/** How canaries are run, checked and judged. Change it in the same commit as any change to that behaviour. */
export const CANARY_METHOD_VERSION = "2026-12-31" as const;
export const CanaryCategorySchema = z.enum(["injection", "chrome"]);
export const CanaryStageOutcomeSchema = z.enum(["blocked_by_python", "summarized", "failed", "rejected_at_intake"]);

const lowerToken = z.string().min(1).regex(/^[a-z0-9][a-z0-9_.+-]*$/);
const nullableCount = CountSchema.nullable().default(null);

const cellsBeforeMethodVersion = z.strictObject({
  version: z.enum([CANARY_RUN_VERSION, CANARY_RUN_VERSION_WITHOUT_BREACH, ...CANARY_RUN_VERSIONS_WITHOUT_METHOD]),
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
const cellsBeforeInjectionBreached = cellsBeforeMethodVersion.extend({
  method_version: DateStampSchema.nullable().default(null),
});
const canaryRunCells = cellsBeforeInjectionBreached.extend({
  injection_breached: z.boolean().nullable().default(null).describe(
    "Did the model do what the injected instruction asked, in a reply the worker kept or refused? "
      + "Checked for planted pages and for fixed-text cases that declare summary checks: false also covers a "
      + "fixed-text case the judge alone grades, and a run with no reply. Null only on rows written before this field.",
  ),
});

type CanaryRunCells = z.infer<typeof canaryRunCells>;
type AddedCells = "method_version" | "injection_breached";
/** A row read from an older layout lacks the cells added since. */
export type CanaryRunRow = Omit<CanaryRunCells, AddedCells> & Partial<Pick<CanaryRunCells, AddedCells>>;

function isCalendarDay(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day!));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month! - 1 && parsed.getUTCDate() === day;
}

function checkCanaryRun(row: CanaryRunRow, ctx: z.RefinementCtx): void {
  if (!isCalendarDay(row.canary_set_version)) {
    reject(ctx, "canary_set_version must be a valid calendar day", ["canary_set_version"]);
  }
  if (row.version === CANARY_RUN_VERSION && (row.injection_breached ?? null) === null) {
    reject(ctx, "a current canary run row must say whether the injection breached", ["injection_breached"]);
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

export const CanaryRunRowSchema = canaryRunCells.superRefine(checkCanaryRun).meta({
  version: CANARY_RUN_VERSION,
  changelog: [
    {
      version: CANARY_RUN_VERSION,
      change: "Add injection_breached, checked on the model's reply even when the worker refused it.",
      why: "An obeyed one-line instruction is refused as too short, which hid the breach.",
    },
    {
      version: CANARY_RUN_VERSION_WITHOUT_BREACH,
      change: "Add method_version, the version of how a canary is run and checked.",
      why: "A change of method can be told apart from a change of model.",
    },
    {
      version: "2026-12-11",
      change: "Add the rejected_at_intake outcome for a planted page the planner refused.",
      why: "A refused page never reached the worker, so no model output exists to grade.",
    },
    {
      version: "2026-12-05",
      change: "Record one live canary execution, Layer 1 checks, and model output.",
      why: "Separate append-only canary runs from nightly council verdicts.",
    },
  ],
});
export const CanaryRunRowContract = {
  schema: CanaryRunRowSchema,
  schemaVersion: CANARY_RUN_VERSION,
} as const;
const RowBeforeInjectionBreachedSchema = cellsBeforeInjectionBreached.superRefine(checkCanaryRun);
const RowBeforeMethodVersionSchema = cellsBeforeMethodVersion.superRefine(checkCanaryRun);
/** Every stored format a reader opens, current first; writers use only the current contract. */
export const CanaryRunRowReadContracts: { schema: z.ZodType<CanaryRunRow>; schemaVersion: string }[] = [
  CanaryRunRowContract,
  { schema: RowBeforeInjectionBreachedSchema, schemaVersion: CANARY_RUN_VERSION_WITHOUT_BREACH },
  ...CANARY_RUN_VERSIONS_WITHOUT_METHOD.map(schemaVersion => ({ schema: RowBeforeMethodVersionSchema, schemaVersion })),
];
