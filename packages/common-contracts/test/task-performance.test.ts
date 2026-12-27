/** Can the native writer distinguish available task measurements from missing ones, and refuse impossible ones? */
import { expect, test } from "bun:test";
import {
  COUNCIL_TASK_PERFORMANCE_VERSION, GENERATION_TASK_PERFORMANCE_VERSION, LEGACY_TASK_PERFORMANCE_VERSION,
  NATIVE_SERVING_TASK_PERFORMANCE_VERSION, ReadTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION,
  TaskPerformanceRowSchema,
} from "../src/index";

const terminal = {
  version: TASK_PERFORMANCE_VERSION, date: "2026-11-25",
  run_id: "2026-11-25-1", pipeline_name: "digest", task_name: "serve-summary", shard: 2,
  task_kind: "model-serving", outcome: "error", subject_id: "summary",
};

test("retains an observed zero without inventing its other serving total", () => {
  expect(TaskPerformanceRowSchema.parse({ ...terminal, "llamacpp:prompt_tokens_total": 0 })).toMatchObject({
    "llamacpp:prompt_tokens_total": 0,
    "llamacpp:prompt_seconds_total": null,
    elapsed_ms: null,
    host_unit_id: null,
  });
});

test("refuses nonfinite generation seconds before the record can be written", () => {
  for (const seconds of [Infinity, -Infinity, NaN]) {
    expect(TaskPerformanceRowSchema.safeParse({
      ...terminal, "llamacpp:tokens_predicted_total": 1, "llamacpp:tokens_predicted_seconds_total": seconds,
    }).success).toBe(false);
  }
});

const identity = {
  version: TASK_PERFORMANCE_VERSION, date: "2026-11-25", run_id: "2026-11-25-1", pipeline_name: "digest",
  task_name: "work", shard: 0,
};
const phase = { ...identity, task_kind: "workflow-task", outcome: "cancelled", elapsed_ms: 0 };
const judge = { ...phase, task_kind: "judge", subject_id: "quality" };
const serving = { ...identity, task_kind: "model-serving", outcome: "error", subject_id: "summary" };
const legacyServing = { ...serving, version: LEGACY_TASK_PERFORMANCE_VERSION, server_prompt_tokens: 0 };
const generation = { "llamacpp:tokens_predicted_total": 0, "llamacpp:tokens_predicted_seconds_total": 0.25 };
const generationServing = { ...serving, ...generation, version: GENERATION_TASK_PERFORMANCE_VERSION };
const peak = { "llamacpp:n_tokens_max": 1927 };
const judging = { drawn_pairs_per_minute: 1.5, cgroup_nr_throttled: 0, cgroup_throttled_usec: 0 };
const council = { version: COUNCIL_TASK_PERFORMANCE_VERSION };
const ram = { machine_memory_available_min_kib: 0, machine_memory_total_kib: 8192 };
const readyWork = { work_window: "ready-work", started_at: "2026-11-25T00:00:00Z", finished_at: "2026-11-25T00:00:01Z" };
const worker = { role: "digest-worker", slot: 0, cpu_time_ms: 0, rss_peak_sampled_kib: null };
const inventory = { process_measurements: [worker], process_inventory_coverage: "partial" };
const emptyGroup = Object.fromEntries([
  "reason", "usage_usec", "nr_throttled", "throttled_usec", "cpu_quota_state", "cpu_quota_usec", "cpu_period_usec",
  "cpuset_effective_count", "memory_reason", "memory_baseline_bytes", "memory_current_bytes", "memory_peak_bytes",
  "peak_method", "memory_max_state", "memory_max_bytes", "memory_high_state", "memory_high_bytes",
].map((name) => [name, null]));
const cpuOnly = { ...emptyGroup, usage_usec: 0, memory_reason: "configured_off" };
const measuredGroup = {
  ...cpuOnly, memory_reason: null, memory_baseline_bytes: 2048, memory_current_bytes: 1024, memory_peak_bytes: 3072,
  peak_method: "exact", memory_high_state: "finite", memory_high_bytes: 4096, memory_max_state: "unlimited",
};
const { version: _version, ...unversioned } = phase;

test.each<[string, object, boolean]>([
  ["phase with measurements missing", phase, true],
  ["judge with a measured zero", { ...judge, model_calls: 0 }, true],
  ["serving with only one observed zero", { ...serving, "llamacpp:prompt_tokens_total": 0 }, true],
  ["current row rejects legacy columns", { ...serving, server_prompt_tokens: 0 }, false],
  ["serving generation without a prompt reading", { ...serving, ...generation }, true],
  ["serving without generation in the original format", legacyServing, true],
  ["legacy row refuses both names for one reading", { ...legacyServing, "llamacpp:prompt_tokens_total": 0 }, false],
  ["generation not supported in the original format", { ...legacyServing, ...generation }, false],
  ["only one generation total", { ...serving, "llamacpp:tokens_predicted_total": 1 }, false],
  ["generation on a judge", { ...judge, ...generation }, false],
  ["negative generation time", { ...serving, ...generation, "llamacpp:tokens_predicted_seconds_total": -1 }, false],
  ["unsafe generation count", { ...serving, ...generation, "llamacpp:tokens_predicted_total": 2 ** 53 }, false],
  ["historical generation layout", generationServing, true],
  ["context without a speed", { ...serving, ...peak }, true],
  ["context on historical generation", { ...generationServing, ...peak }, false],
  ["context on the Council layout", { ...serving, ...peak, ...council }, true],
  ["context on a judge", { ...judge, ...peak }, false],
  ["drawn-pair instrumentation", { ...judge, ...judging }, true],
  ["incomplete cgroup deltas", { ...judge, ...judging, cgroup_throttled_usec: null }, false],
  ["drawn-pair instrumentation on other work", { ...phase, ...judging }, false],
  ["same instant at distinct precisions",
    { ...phase, started_at: "2026-11-25T00:00:00Z", finished_at: "2026-11-25T00:00:00.000Z" }, true],
  ["missing version", unversioned, false],
  ["unrecognized version", { ...phase, version: "2026-11-24" }, false],
  ["invalid accounting day", { ...phase, date: "2026-02-29" }, false],
  ["local time", { ...phase, finished_at: "2026-11-25T00:00:00" }, false],
  ["inverted interval",
    { ...phase, started_at: "2026-11-25T00:00:00.001Z", finished_at: "2026-11-25T00:00:00Z" }, false],
  ["invalid host reference", { ...phase, host_unit_id: "not-an-id" }, false],
  ["elapsed missing", { ...phase, elapsed_ms: null }, false],
  ["elapsed on serving", { ...serving, model_load_ms: 1, elapsed_ms: 0 }, false],
  ["judge without subject", { ...judge, subject_id: null }, false],
  ["serving without subject", { ...serving, subject_id: null, model_load_ms: 1 }, false],
  ["serving without measurements", serving, false],
  ["serving cell on a phase", { ...phase, "llamacpp:prompt_seconds_total": 0 }, false],
  ["phase cell on serving", { ...serving, model_load_ms: 1, tokens_out: 0 }, false],
  ["CPU percentage past its bound", { ...phase, machine_cpu_busy_pct: 100.1 }, false],
  ["zero available with measured total", { ...phase, ...ram }, true],
  ["historical minimum with no matching total", { ...phase, ...council, machine_memory_available_min_kib: 0 }, true],
  ["historical version with new RAM evidence",
    { ...phase, ...ram, version: NATIVE_SERVING_TASK_PERFORMANCE_VERSION }, false],
  ["capacity without an observed minimum", { ...phase, machine_memory_total_kib: 8192 }, false],
  ["zero reported capacity", { ...phase, ...ram, machine_memory_total_kib: 0 }, false],
  ["available exceeds capacity", { ...phase, ...ram, machine_memory_available_min_kib: 8193 }, false],
  ["unsafe integer reading", { ...phase, worker_rss_peak_kib: 2 ** 53 }, false],
  ["negative CPU time", { ...phase, worker_cpu_time_ms: -1 }, false],
  ["ready work with no resource samples and a known zero", { ...phase, ...readyWork, completed_count: 0 }, true],
  ["judge with an unknown finalized count", { ...judge, ...readyWork }, true],
  ["count without a work window", { ...phase, completed_count: 0 }, false],
  ["ready work without a closing endpoint", { ...phase, work_window: "ready-work" }, false],
  ["ready work on the older native stamp",
    { ...phase, ...readyWork, version: NATIVE_SERVING_TASK_PERFORMANCE_VERSION }, false],
  ["ready work on a serving lifetime", { ...serving, ...readyWork, ...generation }, false],
  ["unsafe finalized count", { ...judge, ...readyWork, completed_count: 2 ** 53 }, false],
  ["CPU-only private scope retains an observed zero", { ...phase, ...readyWork, task_cgroup: cpuOnly }, true],
  ["group RAM threshold is independent of a hard limit", { ...judge, ...readyWork, task_cgroup: measuredGroup }, true],
  ["unverified ownership does not imply a zero",
    { ...phase, ...readyWork, task_cgroup: { ...emptyGroup, reason: "ownership_unverified" } }, true],
  ["unverified groups cannot contain usage",
    { ...phase, ...readyWork, task_cgroup: { ...cpuOnly, reason: "ownership_unverified" } }, false],
  ["group readings outside ready work", { ...phase, task_cgroup: cpuOnly }, false],
  ["memory off rejects group charge",
    { ...phase, ...readyWork, task_cgroup: { ...cpuOnly, memory_baseline_bytes: 0 } }, false],
  ["peak cannot precede a higher measured baseline",
    { ...phase, ...readyWork, task_cgroup: { ...measuredGroup, memory_peak_bytes: 2047 } }, false],
  ["group process identity cannot leave the collector",
    { ...phase, ...readyWork, task_cgroup: { ...cpuOnly, pid: 42 } }, false],
  ["named process evidence can be partial", { ...phase, ...readyWork, ...inventory }, true],
  ["named process evidence cannot duplicate a flat reading",
    { ...phase, ...readyWork, ...inventory, worker_cpu_time_ms: 0 }, false],
  ["two workers cannot share a slot", { ...phase, ...readyWork, ...inventory, process_measurements: [worker, worker] }, false],
  ["process pin cannot enter a durable row",
    { ...phase, ...readyWork, ...inventory, process_measurements: [{ ...worker, pid: 42 }] }, false],
  ["process evidence must be bounded", {
    ...phase, ...readyWork, ...inventory,
    process_measurements: Array.from({ length: 17 }, (_, slot) => ({ ...worker, slot })),
  }, false],
  ["payload stamps a writer identity", { ...phase, attempt: 1 }, false],
  ["raw samples instead of a summary", { ...phase, samples: [] }, false],
])("%s", (_name, payload, accepted) => {
  expect(ReadTaskPerformanceRowSchema.safeParse(payload).success).toBe(accepted);
});
