/** Which trusted execution and settings may file Task Performance rows? */
import { z } from "zod";
import {
  AccountingDaySchema, CommitShaSchema, CompressionSchema, CountSchema, JobNameSchema,
  PositiveCountSchema, RunIdSchema,
} from "@idhazh/common-contracts";

export const TaskPerformanceExecutionSchema = z.strictObject({
  run_id: RunIdSchema,
  attempt: PositiveCountSchema,
  pipeline_name: JobNameSchema,
  shard: CountSchema,
  git_sha: CommitShaSchema,
  accounting_days: z.array(AccountingDaySchema).min(1)
    .refine(days => new Set(days).size === days.length, "accounting days must be distinct"),
  runner_job: JobNameSchema.optional(),
});
export type TaskPerformanceExecution = z.infer<typeof TaskPerformanceExecutionSchema>;

const TaskPerformanceSettingsSchema = z.object({
  observability: z.object({ memory_profiling_enabled: z.boolean() }),
  ledger: z.object({
    format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema,
  }),
});
export type TaskPerformanceSettings = z.infer<typeof TaskPerformanceSettingsSchema>;

export function resolveTaskMemory(request: string | undefined, settings: TaskPerformanceSettings): boolean {
  const choice = z.enum(["inherit", "on", "off"]).parse(request ?? "inherit");
  return choice === "inherit" ? settings.observability.memory_profiling_enabled : choice === "on";
}

export async function loadTaskPerformanceSettings(
  path: string | URL,
): Promise<TaskPerformanceSettings> {
  return TaskPerformanceSettingsSchema.parse(await Bun.file(path).json());
}
