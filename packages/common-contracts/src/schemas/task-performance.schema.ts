/** Which measured cells can one terminal pipeline task file? */
import { z } from "zod";
import { CountSchema, JobNameSchema, NonNegativeSchema, PositiveCountSchema, RunIdSchema, UnitIdSchema, reject } from "./primitives";
import { AccountingDaySchema, RecordedInstantSchema } from "./recorded-instant.schema";
import { TaskProcessCoverageSchema, TaskProcessReadingsSchema } from "./task-process.schema";
import { TaskCgroupReadingSchema } from "./task-cgroup.schema";

export * from "./task-process.schema";
export * from "./task-cgroup.schema";

export const TASK_PERFORMANCE_VERSION = "2026-12-11" as const;
const MACHINE_RAM_TASK_PERFORMANCE_VERSION = "2026-12-11" as const;
export const NATIVE_SERVING_TASK_PERFORMANCE_VERSION = "2026-12-10" as const;
export const COUNCIL_TASK_PERFORMANCE_VERSION = "2026-11-30" as const;
export const GENERATION_TASK_PERFORMANCE_VERSION = "2026-11-28" as const;
export const LEGACY_TASK_PERFORMANCE_VERSION = "2026-11-25" as const;
export const TaskPerformanceKindSchema = z.enum(["workflow-task", "model-serving", "judge"]);
export const TaskPerformanceOutcomeSchema = z.enum(["success", "error", "cancelled"]);

const instant = RecordedInstantSchema.nullable().default(null);
const reading = NonNegativeSchema.nullable().default(null);
const percent = NonNegativeSchema.max(100).nullable().default(null);
const count = CountSchema.nullable().default(null);

export const SERVING_SERIES = {
  promptTokens: "llamacpp:prompt_tokens_total",
  promptSeconds: "llamacpp:prompt_seconds_total",
  generationTokens: "llamacpp:tokens_predicted_total",
  generationSeconds: "llamacpp:tokens_predicted_seconds_total",
  contextPeak: "llamacpp:n_tokens_max",
} as const;
const LEGACY_SERVING_COLUMNS = {
  server_prompt_seconds: SERVING_SERIES.promptSeconds,
  server_prompt_tokens: SERVING_SERIES.promptTokens,
  server_generation_tokens: SERVING_SERIES.generationTokens,
  server_generation_seconds: SERVING_SERIES.generationSeconds,
  server_context_peak_tokens: SERVING_SERIES.contextPeak,
} as const;
const legacyServingVersions = [
  LEGACY_TASK_PERFORMANCE_VERSION, GENERATION_TASK_PERFORMANCE_VERSION, COUNCIL_TASK_PERFORMANCE_VERSION,
] as const;

export const TaskPerformanceIdentitySchema = z.strictObject({
  run_id: RunIdSchema,
  pipeline_name: JobNameSchema,
  task_name: JobNameSchema,
  shard: CountSchema,
});
const readyWorkMeasurementCells = z.strictObject({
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
  [SERVING_SERIES.promptSeconds]: reading,
  [SERVING_SERIES.promptTokens]: count,
  model_calls: count,
  tokens_in: count,
  tokens_out: count,
  model_seconds: reading,
  [SERVING_SERIES.generationTokens]: count,
  [SERVING_SERIES.generationSeconds]: reading,
  [SERVING_SERIES.contextPeak]: PositiveCountSchema.nullable().default(null),
  drawn_pairs_per_minute: reading,
  cgroup_nr_throttled: count,
  cgroup_throttled_usec: count,
  work_window: z.literal("ready-work").nullable().default(null),
  completed_count: count,
});
const processCells = {
  process_measurements: TaskProcessReadingsSchema.nullable().default(null),
  process_inventory_coverage: TaskProcessCoverageSchema.nullable().default(null),
};
const cgroupCell = { task_cgroup: TaskCgroupReadingSchema.nullable().default(null) };
const measurementCells = readyWorkMeasurementCells.extend({ ...processCells, ...cgroupCell });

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
  if ((row[SERVING_SERIES.generationTokens] === null) !== (row[SERVING_SERIES.generationSeconds] === null)) {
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
    row.model_load_ms, row[SERVING_SERIES.promptSeconds], row[SERVING_SERIES.promptTokens],
    row[SERVING_SERIES.generationTokens], row[SERVING_SERIES.generationSeconds], row[SERVING_SERIES.contextPeak],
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
const readyWorkCells = z.strictObject({
  version: z.literal(TASK_PERFORMANCE_VERSION),
  date: AccountingDaySchema,
  ...TaskPerformanceIdentitySchema.shape,
  ...readyWorkMeasurementCells.shape,
});
const taskPerformanceCells = readyWorkCells.extend({
  version: z.enum([
    ...legacyServingVersions, NATIVE_SERVING_TASK_PERFORMANCE_VERSION, TASK_PERFORMANCE_VERSION,
  ]),
  ...processCells,
  ...cgroupCell,
});
export type TaskPerformanceRow = z.infer<typeof taskPerformanceCells>;

function checkTaskPerformance(row: TaskPerformanceRow, ctx: z.RefinementCtx): void {
  checkMeasurement(row, ctx);
  if (row.version === LEGACY_TASK_PERFORMANCE_VERSION && row[SERVING_SERIES.generationTokens] !== null) {
    reject(ctx, "legacy task rows cannot report server generation totals");
  }
  if (row.version < COUNCIL_TASK_PERFORMANCE_VERSION && [
    row[SERVING_SERIES.contextPeak], row.drawn_pairs_per_minute, row.cgroup_nr_throttled, row.cgroup_throttled_usec,
  ].some(value => value !== null)) {
    reject(ctx, "legacy task rows cannot report Council performance measurements");
  }
  if (row.version < MACHINE_RAM_TASK_PERFORMANCE_VERSION && row.machine_memory_total_kib !== null) {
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
export const ReadTaskPerformanceRowSchema = z.preprocess(value => {
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || !("version" in value)) return value;
  const earlierSameDay = value.version === TASK_PERFORMANCE_VERSION
    && Object.keys(LEGACY_SERVING_COLUMNS).every(key => Object.hasOwn(value, key));
  if (!earlierSameDay && !legacyServingVersions.some(version => version === value.version)) return value;
  const native: Record<string, unknown> = { ...value };
  for (const [older, current] of Object.entries(LEGACY_SERVING_COLUMNS)) {
    if (!Object.hasOwn(native, older)) continue;
    if (Object.hasOwn(native, current)) return value; // The strict reader refuses both names.
    native[current] = native[older];
    delete native[older];
  }
  return native;
}, TaskPerformanceRowSchema);

// Verify original raw layouts before normalizing their values for retry comparison.
function checkHistoricalRow(row: unknown, ctx: z.RefinementCtx): void {
  if (!ReadTaskPerformanceRowSchema.safeParse(row).success) {
    reject(ctx, "historical Task Performance row has invalid measurements");
  }
}
const storedInventory = {
  process_measurements: TaskProcessReadingsSchema.nullable(),
  process_inventory_coverage: TaskProcessCoverageSchema.nullable(),
};
const CurrentStoredTaskPerformanceRowSchema = CurrentTaskPerformanceRowSchema.safeExtend({
  ...storedInventory, task_cgroup: TaskCgroupReadingSchema.nullable(),
});
const NativeOwnedProcessRowSchema = readyWorkCells.extend(storedInventory).superRefine(checkHistoricalRow);
export const ReadyWorkTaskPerformanceRowContract = {
  schema: readyWorkCells.superRefine(checkHistoricalRow), schemaVersion: TASK_PERFORMANCE_VERSION,
};
const preWorkWindowCells = readyWorkCells.omit({ work_window: true, completed_count: true });
const MachineRamTaskPerformanceRowSchema = preWorkWindowCells
  .extend({ version: z.literal(MACHINE_RAM_TASK_PERFORMANCE_VERSION) })
   .superRefine(checkHistoricalRow);
const preMemoryCells = preWorkWindowCells.omit({ machine_memory_total_kib: true });
const NativeServingTaskPerformanceRowSchema = preMemoryCells
  .extend({ version: z.literal(NATIVE_SERVING_TASK_PERFORMANCE_VERSION) })
  .superRefine(checkHistoricalRow);
const nativeServingKeys = {
  [SERVING_SERIES.promptSeconds]: true, [SERVING_SERIES.promptTokens]: true,
  [SERVING_SERIES.generationTokens]: true, [SERVING_SERIES.generationSeconds]: true, [SERVING_SERIES.contextPeak]: true,
} as const;
const earlierServingCells = {
  server_prompt_seconds: measurementCells.shape[SERVING_SERIES.promptSeconds],
  server_prompt_tokens: measurementCells.shape[SERVING_SERIES.promptTokens],
  server_generation_tokens: measurementCells.shape[SERVING_SERIES.generationTokens],
  server_generation_seconds: measurementCells.shape[SERVING_SERIES.generationSeconds],
  server_context_peak_tokens: measurementCells.shape[SERVING_SERIES.contextPeak],
};
// Same-day files written before the serving-name sync have their own physical layouts.
const earlierReadyWorkCells = readyWorkCells.omit(nativeServingKeys).extend(earlierServingCells);
const EarlierReadyWorkRowSchema = earlierReadyWorkCells.superRefine(checkHistoricalRow);
const EarlierOwnedProcessRowSchema = earlierReadyWorkCells.extend(storedInventory).superRefine(checkHistoricalRow);
const renamedCells = preMemoryCells.omit(nativeServingKeys).extend(earlierServingCells);
export const CouncilTaskPerformanceRowSchema = renamedCells
  .extend({ version: z.literal(COUNCIL_TASK_PERFORMANCE_VERSION) })
  .superRefine(checkHistoricalRow);
const preCouncilCells = renamedCells.omit({
  server_context_peak_tokens: true, drawn_pairs_per_minute: true,
  cgroup_nr_throttled: true, cgroup_throttled_usec: true,
});
export const GenerationTaskPerformanceRowSchema = preCouncilCells
  .extend({ version: z.literal(GENERATION_TASK_PERFORMANCE_VERSION) })
  .superRefine(checkHistoricalRow);
export const LegacyTaskPerformanceRowSchema = preCouncilCells
  .omit({ server_generation_tokens: true, server_generation_seconds: true })
  .extend({ version: z.literal(LEGACY_TASK_PERFORMANCE_VERSION) })
  .superRefine(checkHistoricalRow);

const rawTaskPerformanceSchemas = [
  CurrentStoredTaskPerformanceRowSchema, NativeOwnedProcessRowSchema, ReadyWorkTaskPerformanceRowContract.schema,
  EarlierOwnedProcessRowSchema, EarlierReadyWorkRowSchema,
  MachineRamTaskPerformanceRowSchema, NativeServingTaskPerformanceRowSchema,
  CouncilTaskPerformanceRowSchema, GenerationTaskPerformanceRowSchema, LegacyTaskPerformanceRowSchema,
] as const;
export const StoredTaskPerformanceRowSchema = z.union(rawTaskPerformanceSchemas);
export const CurrentTaskPerformanceRowContract = {
  schema: CurrentStoredTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION,
};
export const MachineRamTaskPerformanceRowContract = {
  schema: MachineRamTaskPerformanceRowSchema, schemaVersion: MACHINE_RAM_TASK_PERFORMANCE_VERSION,
};
export const TaskPerformanceRawContracts = rawTaskPerformanceSchemas.map(schema => ({
  schema, schemaVersion: schema.shape.version.value,
}));
export type CurrentTaskPerformanceRow = z.infer<typeof CurrentTaskPerformanceRowSchema>;
export type StoredTaskPerformanceRow = z.infer<typeof StoredTaskPerformanceRowSchema>;
