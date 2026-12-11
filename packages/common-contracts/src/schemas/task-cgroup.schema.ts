/** What can a verified private Linux workload group report for one task window? */
import { z } from "zod";
import { CountSchema, PositiveCountSchema, reject } from "./primitives";

export const TaskCgroupSetupReasonSchema = z.enum([
  "configured_off", "unsupported_platform", "cgroup_view_unavailable", "setup_denied", "setup_failed",
]);
export const TaskCgroupReasonSchema = z.enum([
  ...TaskCgroupSetupReasonSchema.options, "not_prepared", "ownership_unverified",
  "window_unverified", "counter_unavailable", "counter_reset",
]);
const LimitState = z.enum(["finite", "unlimited", "unknown"]);

export const TaskCgroupReadingSchema = z.strictObject({
  reason: TaskCgroupReasonSchema.nullable(),
  usage_usec: CountSchema.nullable(),
  nr_throttled: CountSchema.nullable(),
  throttled_usec: CountSchema.nullable(),
  cpu_quota_state: LimitState.nullable(),
  cpu_quota_usec: PositiveCountSchema.nullable(),
  cpu_period_usec: PositiveCountSchema.nullable(),
  cpuset_effective_count: PositiveCountSchema.nullable(),
  memory_reason: z.enum(["configured_off", "controller_unavailable"]).nullable(),
  memory_baseline_bytes: CountSchema.nullable(),
  memory_current_bytes: CountSchema.nullable(),
  memory_peak_bytes: CountSchema.nullable(),
  peak_method: z.enum(["exact", "sampled_lower_bound"]).nullable(),
  memory_max_state: LimitState.nullable(),
  memory_max_bytes: CountSchema.nullable(),
  memory_high_state: LimitState.nullable(),
  memory_high_bytes: CountSchema.nullable(),
}).superRefine(({ reason, ...reading }, ctx) => {
  if (reason !== null) {
    if (Object.values(reading).some(value => value !== null)) reject(ctx, "unverified groups cannot report readings");
    return;
  }
  if (reading.usage_usec === null) reject(ctx, "verified groups require a CPU usage delta", ["usage_usec"]);
  if ((reading.nr_throttled === null) !== (reading.throttled_usec === null)) {
    reject(ctx, "throttling deltas must be reported together");
  }
  if ((reading.cpu_quota_state === "finite") !== (reading.cpu_quota_usec !== null)
    || (reading.cpu_quota_usec === null) !== (reading.cpu_period_usec === null)) {
    reject(ctx, "finite CPU quota requires an amount and period");
  }
  const { memory_reason, memory_baseline_bytes, memory_current_bytes, memory_peak_bytes, peak_method,
    memory_max_state, memory_max_bytes, memory_high_state, memory_high_bytes } = reading;
  if ((memory_max_state === "finite") !== (memory_max_bytes !== null)
    || (memory_high_state === "finite") !== (memory_high_bytes !== null)) {
    reject(ctx, "finite RAM limits require byte values");
  }
  const memory = [memory_baseline_bytes, memory_current_bytes, memory_peak_bytes, peak_method,
    memory_max_state, memory_max_bytes, memory_high_state, memory_high_bytes];
  if (memory_reason === "configured_off" && memory.some(value => value !== null)) {
    reject(ctx, "disabled group RAM cannot have readings");
  }
  if ((memory_peak_bytes === null) !== (peak_method === null)
    || (memory_peak_bytes !== null && memory_peak_bytes < Math.max(memory_baseline_bytes ?? 0, memory_current_bytes ?? 0))) {
    reject(ctx, "group peak requires its method and cannot be below an observed endpoint", ["memory_peak_bytes"]);
  }
});
export type TaskCgroupReading = z.infer<typeof TaskCgroupReadingSchema>;
export type TaskCgroupReason = z.infer<typeof TaskCgroupReasonSchema>;
