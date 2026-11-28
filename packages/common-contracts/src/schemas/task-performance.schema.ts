/** Which measured cells can one terminal pipeline task file? */
import { z } from "zod";
import { CountSchema, JobNameSchema, NonNegativeSchema, RunIdSchema, UnitIdSchema, reject } from "./primitives";
import { AccountingDaySchema, RecordedInstantSchema } from "./recorded-instant.schema";

export const TASK_PERFORMANCE_VERSION = "2026-11-28" as const;
export const LEGACY_TASK_PERFORMANCE_VERSION = "2026-11-25" as const;
export const TaskPerformanceKindSchema = z.enum(["workflow-task", "model-serving", "judge"]);
export const TaskPerformanceOutcomeSchema = z.enum(["success", "error", "cancelled"]);

const instant = RecordedInstantSchema.nullable().default(null);
const reading = NonNegativeSchema.nullable().default(null);
const percent = NonNegativeSchema.max(100).nullable().default(null);
const count = CountSchema.nullable().default(null);

const taskPerformanceCells = z.strictObject({
  version: z.enum([LEGACY_TASK_PERFORMANCE_VERSION, TASK_PERFORMANCE_VERSION]),
  date: AccountingDaySchema,
  run_id: RunIdSchema,
  pipeline_name: JobNameSchema,
  task_name: JobNameSchema,
  shard: CountSchema,
  task_kind: TaskPerformanceKindSchema,
  outcome: TaskPerformanceOutcomeSchema,
  subject_id: JobNameSchema.nullable().default(null),
  started_at: instant,
  finished_at: instant,
  host_unit_id: UnitIdSchema.nullable().default(null),
  elapsed_ms: reading,
  machine_cpu_busy_pct: percent,
  machine_cpu_steal_pct: percent,
  machine_memory_available_min_kib: count,
  worker_rss_peak_kib: count,
  worker_cpu_time_ms: reading,
  model_load_ms: reading,
  server_prompt_seconds: reading,
  server_prompt_tokens: count,
  model_calls: count,
  tokens_in: count,
  tokens_out: count,
  model_seconds: reading,
  server_generation_tokens: count,
  server_generation_seconds: reading,
});

export type TaskPerformanceRow = z.infer<typeof taskPerformanceCells>;

function checkTaskPerformance(row: TaskPerformanceRow, ctx: z.RefinementCtx): void {
  if (row.started_at !== null && row.finished_at !== null && Date.parse(row.finished_at) < Date.parse(row.started_at)) {
    reject(ctx, "finished_at must be at or after started_at", ["finished_at"]);
  }
  if (row.task_kind !== "workflow-task" && row.subject_id === null) {
    reject(ctx, "model-serving and judge tasks require subject_id", ["subject_id"]);
  }
  if ((row.server_generation_tokens === null) !== (row.server_generation_seconds === null)) {
    reject(ctx, "server generation totals must be reported together");
  }
  if (row.version === LEGACY_TASK_PERFORMANCE_VERSION && row.server_generation_tokens !== null) {
    reject(ctx, "legacy task rows cannot report server generation totals");
  }
  const serving = [
    row.model_load_ms, row.server_prompt_seconds, row.server_prompt_tokens,
    row.server_generation_tokens, row.server_generation_seconds,
  ];
  if (row.task_kind === "model-serving") {
    const phase = [row.elapsed_ms, row.model_calls, row.tokens_in, row.tokens_out, row.model_seconds];
    if (phase.some((value) => value !== null)) reject(ctx, "model-serving tasks cannot report phase measurements or elapsed_ms");
    if (serving.every((value) => value === null)) reject(ctx, "model-serving tasks require at least one observed serving measurement");
  } else {
    if (row.elapsed_ms === null) reject(ctx, "workflow-task and judge tasks require elapsed_ms", ["elapsed_ms"]);
    if (serving.some((value) => value !== null)) reject(ctx, "only model-serving tasks can report serving measurements");
  }
}

export const TaskPerformanceRowSchema = taskPerformanceCells.superRefine(checkTaskPerformance);
export const CurrentTaskPerformanceRowSchema = TaskPerformanceRowSchema.safeExtend({
  version: z.literal(TASK_PERFORMANCE_VERSION),
});
// Raw files written under the first stamp have neither generation column.
export const LegacyTaskPerformanceRowSchema = taskPerformanceCells
  .omit({ server_generation_tokens: true, server_generation_seconds: true })
  .extend({ version: z.literal(LEGACY_TASK_PERFORMANCE_VERSION) })
  .superRefine((row, ctx) => checkTaskPerformance({
    ...row, server_generation_tokens: null, server_generation_seconds: null,
  }, ctx));

export type CurrentTaskPerformanceRow = z.infer<typeof CurrentTaskPerformanceRowSchema>;
export type StoredTaskPerformanceRow = CurrentTaskPerformanceRow | z.infer<typeof LegacyTaskPerformanceRowSchema>;
