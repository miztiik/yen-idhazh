/** Which declaration may one Gardener task make, and which cross-field refusals does each kind carry? */
import { z } from "zod";
import { LedgerNameSchema } from "./envelope.schema";
import { RelPathSchema, reject } from "./primitives";

export const GARDENER_TASK_VERSION = "2026-12-27" as const;
const taskContract = {
  version: GARDENER_TASK_VERSION,
  readCompatibility: "current_only; a declaration is committed with the code that reads it and read within one run at one commit",
  changelog: [
    {
      version: "2026-12-27",
      change: "Add the leftover-workflow-runs collection.",
      why: "Runs of workflows that only lived on deleted branches keep those workflows listed under Actions.",
    },
    {
      version: "2026-12-24",
      change: "Remove unused multi-series retention and name the hand prune command.",
      why: "Every live retention task has one day or forever window; the refusal is read by prune-ledger-days.",
    },
    {
      version: "2026-12-22",
      change: "Say what an omitted lookback means in the field descriptions.",
      why: "A reader of a declaration could not tell what leaving the lookback out does.",
    },
    {
      version: "2026-12-21",
      change: "Declare the native Gardener task declarations.",
      why: "The TypeScript Gardener refuses a task declaration it cannot read.",
    },
  ],
} as const;

// GitHub allows a workflow run to be re-run for this many days, and a re-run writes into the day its
// run first wrote. GitHub's number, not a knob: nothing here can move it.
export const GITHUB_RERUN_DAYS = 30;
// The days from the end of a UTC year to the end of its next January. A year is packed only once that
// January is absorbed, so `monthly_keep_days` changes nothing below `daily_keep_days` plus this plus one.
export const JANUARY_DAYS = 31;
// A collection task reads this many UTC days of its own record to find the day its last pass handled
// through: a wake runs once a day, so a week finds the last pass after six missed wakes.
export const DEFAULT_MARK_LOOKBACK_DAYS = 7;

export const TaskLifecycleStatusSchema = z.enum(["active", "paused", "retired"]);
export type TaskLifecycleStatus = z.infer<typeof TaskLifecycleStatusSchema>;

export const TaskKindSchema = z.enum(["retention", "collection", "compaction", "history"]);
export type TaskKind = z.infer<typeof TaskKindSchema>;

// A closed vocabulary: a deletion whose destination is an arbitrary string would be a deletion primitive
// pointed at whatever the file happened to say (Guardrail 11).
export const PrunableCollectionSchema = z.enum(["workflow-artifacts", "workflow-runs", "leftover-workflow-runs"]);
export type PrunableCollection = z.infer<typeof PrunableCollectionSchema>;

export const DaysWindowSchema = z.strictObject({ unit: z.literal("days"), value: z.int().min(1) })
  .describe("Everything older than this many whole days; never zero, so today is never inside it.");
export const MonthsWindowSchema = z.strictObject({ unit: z.literal("months"), value: z.int().min(1) })
  .describe("Everything older than this many calendar months; never zero.");
export const ForeverWindowSchema = z.strictObject({ unit: z.literal("forever") })
  .describe("Nothing is ever old enough: a person chose never to delete what this covers.");
// `forever` carries no value at all, rather than a number that means never.
export const WindowSchema = z.discriminatedUnion("unit", [DaysWindowSchema, MonthsWindowSchema, ForeverWindowSchema]);
export type TaskWindow = z.infer<typeof WindowSchema>;
const RetentionWindowSchema = z.discriminatedUnion("unit", [DaysWindowSchema, ForeverWindowSchema]);

// The keys every declaration carries, whatever its kind. `dry_run` has no default: a declaration says in
// so many words whether it deletes, so a fresh clone never starts deleting on its first run.
const declaredCells = {
  lifecycle_status: TaskLifecycleStatusSchema,
  window: WindowSchema.describe("How far back this task keeps what it owns."),
  dry_run: z.boolean().describe("True reports what a live pass would take and takes nothing."),
  max_deletes_per_run: z.int().min(0).nullable()
    .describe("The most one pass deletes before it stops and names where the next one starts. Null is no ceiling and 0 is a survey."),
  owns: z.array(RelPathSchema).describe("Repository-relative folders this task may delete or write under, never files."),
  appends_to: z.array(LedgerNameSchema).default(() => [])
    .describe("Ledgers this task writes into through the ledger door without owning their folders."),
  reads: z.array(RelPathSchema).default(() => [])
    .describe("Repository-relative folders this task reads and does not own."),
};

function nests(left: readonly string[], right: readonly string[]): boolean {
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.every((segment, index) => segment === longer[index]);
}

// A folder a task owns is listed for it already, so `reads` names only folders it does not own.
function checkReadsOnlyWhatItDoesNotOwn(
  declaration: { owns: readonly string[]; reads: readonly string[] }, ctx: z.RefinementCtx,
): void {
  declaration.reads.forEach((read, index) => {
    if (declaration.owns.some(owned => nests(read.split("/"), owned.split("/")))) {
      reject(ctx, `${read} is in reads and one folder is or holds the other in owns`, ["reads", index]);
    }
  });
}

export const RetentionPolicySchema = z.strictObject({
  ...declaredCells,
  kind: z.literal(TaskKindSchema.enum.retention),
  window: RetentionWindowSchema,
  lookback: z.int().min(1).nullable().default(null)
    .describe("How many earlier days a scheduled pass checks beyond the one that just expired. Defaults to 7."),
}).superRefine(checkReadsOnlyWhatItDoesNotOwn);
export type RetentionPolicy = z.infer<typeof RetentionPolicySchema>;

export const CollectionTaskPolicySchema = z.strictObject({
  ...declaredCells,
  kind: z.literal(TaskKindSchema.enum.collection),
  collection: PrunableCollectionSchema,
  // GitHub dates a member by its day, and the pass counts whole days back from the wake.
  window: DaysWindowSchema,
  mark_lookback_days: z.int().min(1).default(DEFAULT_MARK_LOOKBACK_DAYS),
}).superRefine(checkReadsOnlyWhatItDoesNotOwn);
export type CollectionTaskPolicy = z.infer<typeof CollectionTaskPolicySchema>;

const compactionCells = z.strictObject({
  ...declaredCells,
  kind: z.literal(TaskKindSchema.enum.compaction),
  // The ledger's periods are its retention, so the two keys other tasks bound deletion with are fixed here.
  window: ForeverWindowSchema,
  max_deletes_per_run: z.null(),
  ledger: LedgerNameSchema,
  state_roots: z.array(RelPathSchema).default(() => ["state"])
    .describe("The trial roots this declaration compacts, in pass order, or ['state'] for production."),
  lookback: z.int().min(1).nullable().default(null)
    .describe("How many months before the month of its newest due day a first pass looks back for its oldest raw day. Defaults to 2 months."),
  // One more than the days GitHub allows a re-run, so no re-run lands in a closed month.
  daily_keep_days: z.int().min(GITHUB_RERUN_DAYS + 1),
  monthly_window: WindowSchema,
  month_deletes_dry_run: z.boolean(),
  monthly_keep_days: z.int().min(1).nullable()
    .describe("Whole days after a UTC year ends before its month files are packed into one yearly file. Null packs no year."),
  // Older declarations leave both yearly keys out: they keep every year and delete nothing.
  yearly_keep_months: z.int().min(1).nullable().default(null),
  yearly_prune_enable: z.boolean().default(false),
  max_periods_per_run: z.int().min(1),
  max_raw_files_per_period: z.int().min(1),
  compact_after_days: z.int().min(1),
  prune_refusal: z.string().min(1).nullable()
    .describe("Null lets the hand command `prune-ledger-days` take days out of this ledger; a sentence refuses it and is printed as the reason."),
});
export type CompactionPolicy = z.infer<typeof compactionCells>;

// Year packing keeps every month file until its year takes it, and waits long enough to change something.
function checkYearPacking(policy: CompactionPolicy, ctx: z.RefinementCtx): void {
  if (policy.yearly_keep_months !== null && policy.monthly_keep_days === null) {
    reject(ctx, "yearly_keep_months requires monthly_keep_days", ["yearly_keep_months"]);
  }
  if (policy.yearly_prune_enable && policy.yearly_keep_months === null) {
    reject(ctx, "yearly_prune_enable requires yearly_keep_months", ["yearly_prune_enable"]);
  }
  if (new Set(policy.state_roots).size !== policy.state_roots.length) {
    reject(ctx, "state_roots repeats a root", ["state_roots"]);
  }
  if (policy.monthly_keep_days === null) return;
  if (policy.monthly_window.unit !== "forever") {
    reject(ctx, "monthly_keep_days packs each finished year, so monthly_window must be forever: a window would delete a month file before its year is packed", ["monthly_window"]);
  }
  const earliest = policy.daily_keep_days + JANUARY_DAYS + 1;
  if (policy.monthly_keep_days < earliest) {
    reject(ctx, `a year is packed only once its next January is absorbed, so monthly_keep_days must be at least ${earliest}`, ["monthly_keep_days"]);
  }
}

export const CompactionPolicySchema = compactionCells.superRefine((policy, ctx) => {
  checkReadsOnlyWhatItDoesNotOwn(policy, ctx);
  checkYearPacking(policy, ctx);
});

export const HistoryPolicySchema = z.strictObject({
  ...declaredCells,
  kind: z.literal(TaskKindSchema.enum.history),
  // The squash cuts history at 00:00 UTC on the day `window.value` days back, and a month has no fixed number of days.
  window: DaysWindowSchema,
  every_days: z.int().min(1).describe("Whole days between two rewrites of history; each one force-pushes main."),
  push_attempts: z.int().min(1).describe("How many pushes one run makes in all, each after a whole new squash on the new tip."),
  push_retry_delay_seconds: z.int().min(0).describe("Seconds a run waits after a refused push before it fetches main and squashes again."),
}).superRefine(checkReadsOnlyWhatItDoesNotOwn);
export type HistoryPolicy = z.infer<typeof HistoryPolicySchema>;

// One declaration, read by the member its `kind` names; every member forbids unknown keys, so a key
// that belongs to another member is refused by name.
export const TaskPolicySchema = z.discriminatedUnion("kind", [
  RetentionPolicySchema, CollectionTaskPolicySchema, CompactionPolicySchema, HistoryPolicySchema,
]).meta(taskContract);
export type TaskPolicy = z.infer<typeof TaskPolicySchema>;
