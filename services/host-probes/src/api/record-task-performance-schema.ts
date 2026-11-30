/** What can a caller send and receive on the Task Performance HTTP command? */
import { z } from "zod";
import {
  AccountingDaySchema, CommitShaSchema, CountSchema, JobNameSchema, NonNegativeSchema,
  PositiveCountSchema, RecordedInstantSchema, RunIdSchema, UnitIdSchema, reject,
} from "@idhazh/common-contracts";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";

const reading = NonNegativeSchema.nullable().default(null);
const count = CountSchema.nullable().default(null);
const percent = NonNegativeSchema.max(100).nullable().default(null);
const instant = RecordedInstantSchema.nullable().default(null);
const taskIdentity = {
  run_id: RunIdSchema, pipeline_name: JobNameSchema, task_name: JobNameSchema, shard: CountSchema,
};
const measurement = z.strictObject({
  task_kind: z.enum(["workflow-task", "model-serving", "judge"]),
  outcome: z.enum(["success", "error", "cancelled"]),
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
  server_generation_tokens: CountSchema.nullable().optional(),
  server_generation_seconds: NonNegativeSchema.nullable().optional(),
  server_context_peak_tokens: PositiveCountSchema.nullable().optional(),
  drawn_pairs_per_minute: NonNegativeSchema.nullable().optional(),
  cgroup_nr_throttled: CountSchema.nullable().optional(),
  cgroup_throttled_usec: CountSchema.nullable().optional(),
});

function checkMeasurement(value: z.infer<typeof measurement>, ctx: z.RefinementCtx): void {
  if (value.started_at !== null && value.finished_at !== null
    && Date.parse(value.finished_at) < Date.parse(value.started_at)) {
    reject(ctx, "finished_at must be at or after started_at", ["finished_at"]);
  }
  if (value.task_kind !== "workflow-task" && value.subject_id === null) {
    reject(ctx, "model-serving and judge tasks require subject_id", ["subject_id"]);
  }
  const generation = [value.server_generation_tokens ?? null, value.server_generation_seconds ?? null];
  if ((generation[0] === null) !== (generation[1] === null)) {
    reject(ctx, "server generation totals must be reported together");
  }
  const throttling = [value.cgroup_nr_throttled ?? null, value.cgroup_throttled_usec ?? null];
  if ((throttling[0] === null) !== (throttling[1] === null)) {
    reject(ctx, "cgroup throttling deltas must be reported together");
  }
  if (value.task_kind !== "judge" && [value.drawn_pairs_per_minute ?? null, ...throttling].some(cell => cell !== null)) {
    reject(ctx, "only judge tasks can report drawn-pair measurements");
  }
  const serving = [
    value.model_load_ms, value.server_prompt_seconds, value.server_prompt_tokens,
    ...generation, value.server_context_peak_tokens ?? null,
  ];
  if (value.task_kind === "model-serving") {
    const phase = [value.elapsed_ms, value.model_calls, value.tokens_in, value.tokens_out, value.model_seconds];
    if (phase.some(cell => cell !== null)) reject(ctx, "model-serving cannot report phase measurements or elapsed_ms");
    if (serving.every(cell => cell === null)) reject(ctx, "model-serving requires at least one serving measurement");
  } else {
    if (value.elapsed_ms === null) reject(ctx, "workflow-task and judge tasks require elapsed_ms", ["elapsed_ms"]);
    if (serving.some(cell => cell !== null)) reject(ctx, "only model-serving tasks can report serving measurements");
  }
}

export const RecordTaskPerformanceRequestSchema = z.strictObject({
  date: AccountingDaySchema,
  writer: z.strictObject({ ...taskIdentity, attempt: PositiveCountSchema, git_sha: CommitShaSchema }),
  measurement: measurement.superRefine(checkMeasurement),
});

const writtenRow = z.strictObject({
  version: AccountingDaySchema,
  date: AccountingDaySchema,
  ...taskIdentity,
  ...measurement.shape,
}).superRefine(checkMeasurement);

export const RecordTaskPerformanceResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("written"), row: writtenRow, files: z.tuple([PersistedLedgerFileSchema]) }),
  z.strictObject({ status: z.literal("disabled"), reason: z.literal("configured_off"), row: z.null(), files: z.tuple([]) }),
  z.strictObject({ status: z.literal("skipped"), reason: z.literal("ledger_not_active"), row: z.null(), files: z.tuple([]) }),
]);
