/** What do the events of one compaction pass say about the periods it chose, refused and took? */
import { z } from "zod";
import { LedgerNameSchema } from "./envelope.schema";
import { DateStampSchema, MonthStampSchema, YearStampSchema, reject } from "./primitives";
import { MemberIdSchema } from "./collection-prune-row.schema";
import { GardenerFaultSchema, StopReasonSchema } from "./gardener-fault.schema";
import {
  CodePlaceSchema, CompactionStepSchema, ErrorTypeSchema, GARDENER_EVENT_CONTRACT, GardenerSeveritySchema,
  LedgerFaultSchema, PeriodRefusalReasonSchema, PeriodStampSchema, StartReasonSchema,
} from "./gardener-event-vocabulary.schema";

// The periods one step may take on this wake, where they start, and why. Not an event on its own: it is
// carried by `PeriodsChosen`.
export const StepChoiceSchema = z.strictObject({
  start: StartReasonSchema.describe("Why the step's periods start where they do."),
  first: PeriodStampSchema.nullable().default(null).describe("The first UTC period the step may take. Null when it may take none."),
  last: PeriodStampSchema.nullable().default(null).describe("The last UTC period the step may take, the same shape as `first`."),
  stopped_because: StopReasonSchema.nullable().default(null)
    .describe("`ceiling` when the cap cut the span short, `deferred` when an operator range starts after the period the step must take first."),
  resume_from: PeriodStampSchema.nullable().default(null)
    .describe("The UTC period the step takes next. Set exactly when `stopped_because` is."),
}).superRefine((choice, ctx) => {
  if ((choice.first === null) !== (choice.last === null)) {
    reject(ctx, "a span names its first and its last period, or neither", ["first"]);
  }
  if (choice.first !== null && choice.last !== null && choice.first > choice.last) {
    reject(ctx, `a span runs forward: ${choice.first} comes after ${choice.last}`, ["last"]);
  }
  if ((choice.stopped_because === null) !== (choice.resume_from === null)) {
    reject(ctx, "a choice that stops names where the step resumes, and only then", ["resume_from"]);
  }
  if (choice.stopped_because === "exhausted" || choice.stopped_because === "failed") {
    reject(ctx, "a choice stops at the cap or at a range that starts late, never exhausted and never for a defect", ["stopped_because"]);
  }
  if (choice.stopped_because === "ceiling" && choice.first === null) {
    reject(ctx, "the cap cuts a span short, so a choice stopped by it has one", ["first"]);
  }
  if (choice.stopped_because === "deferred" && choice.first !== null) {
    reject(ctx, "a refused choice takes nothing, so it has no span", ["first"]);
  }
});
export type StepChoice = z.infer<typeof StepChoiceSchema>;

// Each step chooses periods of its own grain.
const STEP_GRAINS = [
  ["drops", "month", MonthStampSchema],
  ["years", "year", YearStampSchema],
  ["months", "month", MonthStampSchema],
  ["days", "day", DateStampSchema],
] as const;

export const PeriodsChosenDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  ledger: LedgerNameSchema.describe("The ledger the compaction packs."),
  daily_mark: DateStampSchema.nullable().describe("The newest UTC day the day step has packed, or null before its first."),
  monthly_mark: MonthStampSchema.nullable().describe("The newest UTC month the month step has closed, or null before its first."),
  yearly_mark: YearStampSchema.nullable().describe("The newest UTC year the year step has packed, or null before its first."),
  newest_eligible_day: DateStampSchema,
  newest_closable_month: MonthStampSchema,
  keep_line: MonthStampSchema.nullable().describe("The oldest UTC month the monthly window keeps, or null when it keeps every month."),
  newest_packable_year: YearStampSchema.nullable().describe("The newest UTC year old enough to pack, or null when the declaration packs no year."),
  cap: z.int().min(1).describe("`max_periods_per_run`: the most periods one step takes on this wake."),
  operator_range: z.tuple([MonthStampSchema, MonthStampSchema]).nullable()
    .describe("The first and last UTC month a person named for this run, or null on a scheduled wake."),
  month_deletes_dry_run: z.boolean(),
  drops: StepChoiceSchema.nullable().describe("The UTC months the drop step may take, or null when the monthly window keeps every month."),
  years: StepChoiceSchema.nullable().describe("The UTC years the year step may pack, or null when the declaration packs no year."),
  months: StepChoiceSchema,
  days: StepChoiceSchema,
  rerun_span: z.tuple([DateStampSchema, DateStampSchema]).nullable()
    .describe("The first and last packed UTC day whose raw folders the day step names because a GitHub re-run may still write into them."),
}).superRefine((chosen, ctx) => {
  // A declaration that packs years has a year line and a year choice; one that packs none has neither.
  if ((chosen.newest_packable_year === null) !== (chosen.years === null)) {
    reject(ctx, "a year line and a year choice come together", ["years"]);
  }
  // A monthly window that drops months has a keep line and a drop choice; one that keeps every month has neither.
  if ((chosen.keep_line === null) !== (chosen.drops === null)) {
    reject(ctx, "a keep line and a drop choice come together", ["drops"]);
  }
  for (const [name, span] of [["operator_range", chosen.operator_range], ["rerun_span", chosen.rerun_span]] as const) {
    if (span !== null && span[0] > span[1]) reject(ctx, `${name} runs forward: ${span[0]} comes after ${span[1]}`, [name]);
  }
  for (const [step, grain, stamp] of STEP_GRAINS) {
    const choice = chosen[step];
    if (choice === null) continue;
    for (const field of ["first", "last", "resume_from"] as const) {
      const held = choice[field];
      if (held !== null && !stamp.safeParse(held).success) {
        reject(ctx, `the ${step} step chose ${held}, and it chooses UTC ${grain}s`, [step, field]);
      }
    }
  }
}).meta(GARDENER_EVENT_CONTRACT);

export const ExpiredYearsChosenDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  ledger: LedgerNameSchema.describe("The ledger the compaction packs."),
  years: z.array(YearStampSchema).describe("The expired indexed UTC years this pass takes, oldest first. Empty when no year is due."),
}).meta(GARDENER_EVENT_CONTRACT);

// `fault` is the word the task's record carries; `ledger_fault` is the ledger's own word for a file it is
// missing; `reason` is the packing maintainer's word for why it would not pack the period, which a refusal the
// Gardener's own code made does not have. A refusal our own code made has no `error`; one an exception made names
// its type and place.
export const PeriodRefusedDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  ledger: LedgerNameSchema,
  step: CompactionStepSchema,
  period: PeriodStampSchema,
  fault: GardenerFaultSchema,
  ledger_fault: LedgerFaultSchema.nullable().default(null),
  reason: PeriodRefusalReasonSchema.nullable().default(null)
    .describe("The packing maintainer's closed word for why it would not pack the period. Null when the Gardener's own code refused it. The Python line has no such field."),
  error: ErrorTypeSchema.nullable().default(null),
  where: CodePlaceSchema.nullable().default(null),
}).meta(GARDENER_EVENT_CONTRACT);

// Counts that came from outside take the value as given, so logging can never stop a pass.
export const DownloadOverBudgetDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  ledger: LedgerNameSchema,
  resume_from: MemberIdSchema.describe("The period the step stopped at, or the index folder when the marks alone do not fit."),
  needed_bytes: z.int().describe("What fetching that period downloads."),
  room_bytes: z.int().describe("What was left of the shard's budget."),
  max_downloaded_mb: z.int().describe("The shard's whole budget, in MB."),
  stopped_because: StopReasonSchema
    .describe("`ceiling` when a later wake has room for it; `failed` when it is larger than the whole budget."),
}).superRefine((event, ctx) => {
  if (event.stopped_because !== "ceiling" && event.stopped_because !== "failed") {
    reject(ctx, "a download over the budget stops at the ceiling or fails", ["stopped_because"]);
  }
}).meta(GARDENER_EVENT_CONTRACT);

export const LedgerFaultMetDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  ledger: LedgerNameSchema,
  step: CompactionStepSchema,
  period: PeriodStampSchema,
  ledger_fault: LedgerFaultSchema,
}).meta(GARDENER_EVENT_CONTRACT);

// The path is reported as found: this event exists for a file nobody expected, so its name is not held to a grammar.
export const RawFileSkippedDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  path: z.string().min(1).describe("The file, relative to the repository."),
}).meta(GARDENER_EVENT_CONTRACT);

// What one compaction pass did, period by period, and how far each mark reached. Not an event on its own: it
// is carried by `TaskFinished`.
export const PeriodsTakenSchema = z.strictObject({
  days_packed: z.array(DateStampSchema).describe("UTC days no entry named before, now packed: packed, or adopted."),
  days_retaken: z.array(DateStampSchema).describe("Packed UTC days written again, because raw files landed in them."),
  months_closed: z.array(MonthStampSchema),
  years_packed: z.array(YearStampSchema),
  years_expired: z.array(YearStampSchema).describe("Indexed UTC years the yearly expiry deleted, oldest first, or would delete on a dry run."),
  months_dropped: z.array(MonthStampSchema).describe("UTC months the monthly window dropped, or named and kept while its deletes only report."),
  raw_days_dropped: z.array(DateStampSchema).describe("Raw UTC days past the keep line dropped by their paths, or named and kept."),
  empty_periods: z.array(PeriodStampSchema).describe("Periods no entry named before, now empty: looked at, with no row."),
  lost_days: z.array(DateStampSchema),
  set_aside_paths: z.array(z.string()).describe("Files moved to the set-aside folder, by the path each one had."),
  daily_mark: DateStampSchema.nullable().describe("The newest UTC day packed after the pass."),
  monthly_mark: MonthStampSchema.nullable().describe("The newest UTC month closed after the pass."),
  yearly_mark: YearStampSchema.nullable().describe("The newest UTC year packed after the pass."),
});
export type PeriodsTaken = z.infer<typeof PeriodsTakenSchema>;
