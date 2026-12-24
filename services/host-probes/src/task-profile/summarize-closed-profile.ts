/** Which cells from a closed task profile are safe to file as performance evidence? */
import type { TaskProfile } from "./profile-schema";

export function summarizeClosedTaskProfile(profile: TaskProfile) {
  const machineCpu = profile.cpu.value;
  return {
    outcome: profile.outcome,
    started_at: profile.started_at,
    finished_at: profile.finished_at,
    elapsed_ms: profile.elapsed_ms,
    machine_cpu_busy_pct: machineCpu === null ? null : Math.min(100, machineCpu.user + machineCpu.system),
    machine_cpu_steal_pct: machineCpu?.steal ?? null,
    machine_memory_available_min_kib: profile.machine_available_min_kb,
    machine_memory_total_kib: profile.machine_total_at_available_min_kb,
    worker_rss_peak_kib: profile.process_measurements === null ? profile.processes.worker.sampled_rss_max_kb : null,
    worker_cpu_time_ms: profile.process_measurements === null ? profile.processes.worker.cpu.value?.cpu_time_ms ?? null : null,
    process_measurements: profile.process_measurements,
    process_inventory_coverage: profile.process_inventory_coverage,
    task_cgroup: profile.task_cgroup,
  };
}

/** The same cells for a caller that files its own timing and outcome. */
export function summarizeProfileCells(profile: TaskProfile) {
  const { outcome: _outcome, started_at: _started, finished_at: _finished, elapsed_ms: _elapsed, ...cells }
    = summarizeClosedTaskProfile(profile);
  return cells;
}
