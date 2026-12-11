/** Which measured cells can one terminal pipeline task file? */
import { z } from "zod";
import { CountSchema, JobNameSchema, NonNegativeSchema, PositiveCountSchema, RunIdSchema, UnitIdSchema, reject } from "./primitives";
import { AccountingDaySchema, RecordedInstantSchema } from "./recorded-instant.schema";
import { TaskProcessCoverageSchema, TaskProcessReadingsSchema } from "./task-process.schema";
import { TaskCgroupReadingSchema } from "./task-cgroup.schema";

export * from "./task-process.schema";
export * from "./task-cgroup.schema";

export const TASK_PERFORMANCE_VERSION = "2026-12-11" as const;
export const SAMPLED_RAM_TASK_PERFORMANCE_VERSION = "2026-12-10" as const;
export const COUNCIL_TASK_PERFORMANCE_VERSION = "2026-11-30" as const;
export const GENERATION_TASK_PERFORMANCE_VERSION = "2026-11-28" as const;
export const LEGACY_TASK_PERFORMANCE_VERSION = "2026-11-25" as const;
export const TaskPerformanceKindSchema = z.enum(["workflow-task", "model-serving", "judge"]);
export const TaskPerformanceOutcomeSchema = z.enum(["success", "error", "cancelled"]);

const instant = RecordedInstantSchema.nullable().default(null);
const reading = NonNegativeSchema.nullable().default(null);
const percent = NonNegativeSchema.max(100).nullable().default(null);
const count = CountSchema.nullable().default(null);

export const TaskPerformanceIdentitySchema = z.strictObject({
  run_id: RunIdSchema,
  pipeline_name: JobNameSchema,
  task_name: JobNameSchema,
  shard: CountSchema,
});
const measurementCells = z.strictObject({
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
  machine_memory_total_kib: PositiveCountSchema.nullable().default(null),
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
  server_context_peak_tokens: PositiveCountSchema.nullable().default(null),
  drawn_pairs_per_minute: reading,
  cgroup_nr_throttled: count,
  cgroup_throttled_usec: count,
  work_window: z.literal("ready-work").nullable().default(null),
  completed_count: count,
  process_measurements: TaskProcessReadingsSchema.nullable().default(null),
  process_inventory_coverage: TaskProcessCoverageSchema.nullable().default(null),
  task_cgroup: TaskCgroupReadingSchema.nullable().default(null),
});

function checkMeasurement(row: z.infer<typeof measurementCells>, ctx: z.RefinementCtx): void {
  if (row.started_at !== null && row.finished_at !== null && Date.parse(row.finished_at) < Date.parse(row.started_at)) {
    reject(ctx, "finished_at must be at or after started_at", ["finished_at"]);
  }
  if (row.task_kind !== "workflow-task" && row.subject_id === null) {
    reject(ctx, "model-serving and judge tasks require subject_id", ["subject_id"]);
  }
  if (row.work_window !== null) {
    if (row.task_kind === "model-serving" || row.started_at === null || row.finished_at === null) {
      reject(ctx, "ready-work requires a non-serving task and both UTC endpoints", ["work_window"]);
    }
  } else if (row.completed_count !== null) {
    reject(ctx, "completed_count requires a ready-work interval", ["completed_count"]);
  }
  if ((row.process_measurements === null) !== (row.process_inventory_coverage === null)) {
    reject(ctx, "process readings and inventory coverage must be reported together");
  }
  if (row.process_measurements !== null && (row.work_window === null
    || row.worker_cpu_time_ms !== null || row.worker_rss_peak_kib !== null)) {
    reject(ctx, "named readings require ready-work and replace flat worker readings");
  }
  if (row.task_cgroup !== null && row.work_window === null) {
    reject(ctx, "task cgroup readings require a ready-work interval", ["task_cgroup"]);
  }
  if (row.machine_memory_total_kib !== null
    && (row.machine_memory_available_min_kib === null || row.machine_memory_available_min_kib > row.machine_memory_total_kib)) {
    reject(ctx, "sampled RAM total requires a compatible available minimum", ["machine_memory_total_kib"]);
  }
  if ((row.server_generation_tokens === null) !== (row.server_generation_seconds === null)) {
    reject(ctx, "server generation totals must be reported together");
  }
  if ((row.cgroup_nr_throttled === null) !== (row.cgroup_throttled_usec === null)) {
    reject(ctx, "cgroup throttling deltas must be reported together");
  }
  const judging = [row.drawn_pairs_per_minute, row.cgroup_nr_throttled, row.cgroup_throttled_usec];
  if (row.task_kind !== "judge" && judging.some(value => value !== null)) {
    reject(ctx, "only judge tasks can report drawn-pair measurements");
  }
  const serving = [
    row.model_load_ms, row.server_prompt_seconds, row.server_prompt_tokens,
    row.server_generation_tokens, row.server_generation_seconds, row.server_context_peak_tokens,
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

export const TaskPerformanceMeasurementSchema = measurementCells.superRefine(checkMeasurement);
const taskPerformanceCells = z.strictObject({
  version: z.enum([
    LEGACY_TASK_PERFORMANCE_VERSION, GENERATION_TASK_PERFORMANCE_VERSION,
    COUNCIL_TASK_PERFORMANCE_VERSION, SAMPLED_RAM_TASK_PERFORMANCE_VERSION, TASK_PERFORMANCE_VERSION,
  ]),
  date: AccountingDaySchema,
  ...TaskPerformanceIdentitySchema.shape,
  ...measurementCells.shape,
});
export type TaskPerformanceRow = z.infer<typeof taskPerformanceCells>;

function checkTaskPerformance(row: TaskPerformanceRow, ctx: z.RefinementCtx): void {
  checkMeasurement(row, ctx);
  if (row.version === LEGACY_TASK_PERFORMANCE_VERSION && row.server_generation_tokens !== null) {
    reject(ctx, "legacy task rows cannot report server generation totals");
  }
  if (row.version < COUNCIL_TASK_PERFORMANCE_VERSION && [
    row.server_context_peak_tokens, row.drawn_pairs_per_minute, row.cgroup_nr_throttled, row.cgroup_throttled_usec,
  ].some(value => value !== null)) {
    reject(ctx, "legacy task rows cannot report Council performance measurements");
  }
  if (row.version < SAMPLED_RAM_TASK_PERFORMANCE_VERSION && row.machine_memory_total_kib !== null) {
    reject(ctx, "legacy task rows cannot report sampled machine RAM total", ["machine_memory_total_kib"]);
  }
  if (row.version < TASK_PERFORMANCE_VERSION && row.work_window !== null) {
    reject(ctx, "legacy task rows cannot report a ready-work interval", ["work_window"]);
  }
}

export const TaskPerformanceRowSchema = taskPerformanceCells.superRefine(checkTaskPerformance);
export const CurrentTaskPerformanceRowSchema = TaskPerformanceRowSchema.safeExtend({
  version: z.literal(TASK_PERFORMANCE_VERSION),
});
// The ready-work, process inventory and cgroup layouts share a date stamp.
// Require the new physical columns even when their readings are null.
const CurrentStoredTaskPerformanceRowSchema = CurrentTaskPerformanceRowSchema.safeExtend({
  process_measurements: TaskProcessReadingsSchema.nullable(),
  process_inventory_coverage: TaskProcessCoverageSchema.nullable(),
  task_cgroup: TaskCgroupReadingSchema.nullable(),
});
const preCgroupCells = taskPerformanceCells.omit({ task_cgroup: true });
const ProcessInventoryTaskPerformanceRowSchema = preCgroupCells
  .extend({
    version: z.literal(TASK_PERFORMANCE_VERSION),
    process_measurements: TaskProcessReadingsSchema.nullable(),
    process_inventory_coverage: TaskProcessCoverageSchema.nullable(),
  })
  .superRefine((row, ctx) => checkTaskPerformance({ ...row, task_cgroup: null }, ctx));
const preInventoryCells = preCgroupCells.omit({ process_measurements: true, process_inventory_coverage: true });
const unobservedInventory = { process_measurements: null, process_inventory_coverage: null, task_cgroup: null } as const;
const ReadyWorkTaskPerformanceRowSchema = preInventoryCells
  .extend({ version: z.literal(TASK_PERFORMANCE_VERSION) })
  .superRefine((row, ctx) => checkTaskPerformance({ ...row, ...unobservedInventory }, ctx));
const preWorkWindowCells = preInventoryCells.omit({ work_window: true, completed_count: true });
const unobservedWork = { ...unobservedInventory, work_window: null, completed_count: null } as const;
const SampledRamTaskPerformanceRowSchema = preWorkWindowCells
  .extend({ version: z.literal(SAMPLED_RAM_TASK_PERFORMANCE_VERSION) })
  .superRefine((row, ctx) => checkTaskPerformance({ ...row, ...unobservedWork }, ctx));
const preMemoryCells = preWorkWindowCells.omit({ machine_memory_total_kib: true });
const unobservedMemory = { ...unobservedWork, machine_memory_total_kib: null } as const;
const CouncilTaskPerformanceRowSchema = preMemoryCells
  .extend({ version: z.literal(COUNCIL_TASK_PERFORMANCE_VERSION) })
  .superRefine((row, ctx) => checkTaskPerformance({ ...row, ...unobservedMemory }, ctx));
const unobservedCouncil = {
  ...unobservedMemory,
  server_context_peak_tokens: null, drawn_pairs_per_minute: null,
  cgroup_nr_throttled: null, cgroup_throttled_usec: null,
} as const;
const preCouncilCells = preMemoryCells.omit({
  server_context_peak_tokens: true, drawn_pairs_per_minute: true,
  cgroup_nr_throttled: true, cgroup_throttled_usec: true,
});
export const GenerationTaskPerformanceRowSchema = preCouncilCells
  .extend({ version: z.literal(GENERATION_TASK_PERFORMANCE_VERSION) })
  .superRefine((row, ctx) => checkTaskPerformance({ ...row, ...unobservedCouncil }, ctx));
export const LegacyTaskPerformanceRowSchema = preCouncilCells
  .omit({ server_generation_tokens: true, server_generation_seconds: true })
  .extend({ version: z.literal(LEGACY_TASK_PERFORMANCE_VERSION) })
  .superRefine((row, ctx) => checkTaskPerformance({
    ...row, ...unobservedCouncil, server_generation_tokens: null, server_generation_seconds: null,
  }, ctx));

export const StoredTaskPerformanceRowSchema = z.union([
  CurrentStoredTaskPerformanceRowSchema, ProcessInventoryTaskPerformanceRowSchema, ReadyWorkTaskPerformanceRowSchema,
  SampledRamTaskPerformanceRowSchema, CouncilTaskPerformanceRowSchema,
  GenerationTaskPerformanceRowSchema, LegacyTaskPerformanceRowSchema,
]);
export const CurrentTaskPerformanceRowContract = {
  schema: CurrentStoredTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION,
};
export const TaskPerformanceRawContracts = StoredTaskPerformanceRowSchema.options.map(schema => ({
  schema, schemaVersion: schema.shape.version.value,
}));
export type CurrentTaskPerformanceRow = z.infer<typeof CurrentTaskPerformanceRowSchema>;
export type StoredTaskPerformanceRow = z.infer<typeof StoredTaskPerformanceRowSchema>;
