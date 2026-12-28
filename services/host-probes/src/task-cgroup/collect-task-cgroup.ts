/** Retain exact window accounting only after proving real work entered the owned group. */
import { closeSync, readlinkSync } from "node:fs";
import { posix } from "node:path";
import { TaskCgroupReasonSchema } from "@idhazh/common-contracts";
import type { TaskCgroupReading, TaskCgroupReason } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { readLinuxFile } from "../probe/proc-reader";
import { readProcessIdentity } from "../task-profile/process-stat";
import type { CollectorInput, OwnedProcess, TaskEndReason } from "../task-profile/profile-schema";
import { cgroupStamp, groupMembership, locateTaskCgroup } from "./locate-task-cgroup";
import type { TaskCgroupLocation } from "./locate-task-cgroup";
import { cpuQuota, effectiveCpuset, kernelCount, memoryLimit, readCpuStat, readResetMemoryPeak, resetMemoryPeak } from "./read-cgroup-counters";
import { readCgroupToken } from "./task-cgroup-source";

const emptyReading: TaskCgroupReading = {
  reason: null, usage_usec: null, nr_throttled: null, throttled_usec: null,
  cpu_quota_state: null, cpu_quota_usec: null, cpu_period_usec: null, cpuset_effective_count: null,
  memory_reason: null, memory_baseline_bytes: null, memory_current_bytes: null,
  memory_peak_bytes: null, peak_method: null, memory_max_state: null, memory_max_bytes: null,
  memory_high_state: null, memory_high_bytes: null,
};

export const unavailableTaskCgroup = (reason: TaskCgroupReason): TaskCgroupReading => ({ ...emptyReading, reason });

type Input = NonNullable<CollectorInput["task_cgroup"]>;
type Limits = ReturnType<typeof readLimits>;

function readLimits(scope: TaskCgroupLocation, limit: number, memory: boolean) {
  return {
    quota: cpuQuota(scope, limit),
    cpuset: effectiveCpuset(scope, limit),
    hard: memory ? memoryLimit(scope, limit, "memory.max") : null,
    high: memory ? memoryLimit(scope, limit, "memory.high") : null,
  };
}

function stable<T>(opening: T, closing: T): T | null {
  // Both are small scalar observations or fixed-order records produced by readLimits.
  return JSON.stringify(opening) === JSON.stringify(closing) ? opening : null;
}

export class TaskCgroupCollector {
  private readonly limit: number;
  private readonly memory: boolean;
  private readonly pins: OwnedProcess[] = [];
  private reason: TaskCgroupReason | null = null;
  private scope?: TaskCgroupLocation;
  private cpu: ReturnType<typeof readCpuStat> = null;
  private limits?: Limits;
  private baseline: number | null = null;
  private sampledPeak: number | null = null;
  private peakFd: number | null = null;

  constructor(private readonly job: Input, profile: CollectorInput, private readonly scratch: Buffer) {
    this.limit = profile.max_proc_bytes;
    this.memory = profile.config.memory_enabled;
    const { source, work, max_ancestors } = job;
    if (readCgroupToken(source) === null) {
      this.reason = TaskCgroupReasonSchema.parse(source);
      return;
    }
    if (profile.context.procRoot !== undefined || (profile.context.platform ?? process.platform) !== "linux") {
      this.reason = "cgroup_view_unavailable";
      return;
    }
    try {
      const scope = locateTaskCgroup(source, this.limit, max_ancestors);
      const inventory = profile.inventory?.processes;
      const target = profile.target;
      const targetRoles = work === "digest-work" ? ["digest-worker"] : ["similarity-api", "guardrails-api"];
      const require = work === "digest-work" ? ["model-server", "text-analysis-api"] : ["council-launcher", "model-server"];
      if (scope === null || inventory === undefined || target === null
        || !inventory.some(entry => targetRoles.includes(entry.role) && entry.pin?.pid === target.pid
          && entry.pin.start_ticks === target.start_ticks)) {
        this.reason = "ownership_unverified";
        return;
      }
      this.pins.push(target);
      for (const role of require) {
        const entry = inventory.find(entry => entry.role === role);
        if (entry === undefined && work === "digest-work") continue;
        if (entry?.pin == null) { this.reason = "ownership_unverified"; return; }
        this.pins.push(entry.pin);
      }
      if (!this.pins.every(pin => this.admitted(pin, scope, false))) {
        this.reason = "ownership_unverified";
        return;
      }
      this.scope = scope;
      this.limits = readLimits(scope, this.limit, this.memory);
      if (this.memory) this.peakFd = resetMemoryPeak(scope.group);
      this.baseline = this.sample();
      this.cpu = readCpuStat(scope.group, this.limit);
      if (this.cpu === null) this.reason = "counter_unavailable";
    } catch { this.reason = "counter_unavailable"; }
  }

  private admitted(pin: OwnedProcess, scope: TaskCgroupLocation, closing: boolean) {
    const read = () => readProcessIdentity(pin.pid, this.limit, {}, this.scratch);
    const before = read();
    // After an admitted helper exits, its CPU charge remains in the group counter.
    if (before.value === null) return closing && before.reason === "process_exited";
    if (before.value.start_ticks !== pin.start_ticks) return closing;
    try {
      for (const ns of ["cgroup", "mnt"]) {
        if (readlinkSync(`/proc/${pin.pid}/ns/${ns}`) !== readlinkSync(`/proc/self/ns/${ns}`)) return false;
      }
      return groupMembership(pin.pid, this.limit, this.job.max_ancestors) === posix.join(scope.membership, scope.name)
        && read().value?.start_ticks === pin.start_ticks;
    } catch (error) {
      if (closing && error instanceof Error && "code" in error && ["ENOENT", "ESRCH"].includes(String(error.code))) {
        return read().reason === "process_exited";
      }
      return false;
    }
  }

  sample() {
    if (!this.memory || this.scope === undefined || this.reason !== null) return null;
    try {
      const value = kernelCount(readLinuxFile(`${this.scope.group}/memory.current`, this.limit, this.scratch).value);
      if (value !== null) this.sampledPeak = Math.max(this.sampledPeak ?? value, value);
      return value;
    } catch { return null; }
  }

  close(end: TaskEndReason): TaskCgroupReading {
    try {
      if (this.reason !== null) return unavailableTaskCgroup(this.reason);
      if (end !== "explicit_stop") return unavailableTaskCgroup("window_unverified");
      const { scope, cpu, limits } = this;
      if (scope === undefined || cpu === null || limits === undefined) return unavailableTaskCgroup("counter_unavailable");
      const verified = locateTaskCgroup(this.job.source, this.limit, this.job.max_ancestors);
      if (verified?.stamp !== scope.stamp || verified.group !== scope.group
        || !this.pins.every(pin => this.admitted(pin, scope, true))) return unavailableTaskCgroup("ownership_unverified");
      const observed = readCpuStat(scope.group, this.limit);
      if (observed === null) return unavailableTaskCgroup("counter_unavailable");
      const usage = observed.usage - cpu.usage;
      const throttle = observed.throttle && cpu.throttle ? {
        count: observed.throttle.count - cpu.throttle.count, usec: observed.throttle.throttled - cpu.throttle.throttled,
      } : null;
      if (usage < 0 || (throttle !== null && (throttle.count < 0 || throttle.usec < 0))) {
        return unavailableTaskCgroup("counter_reset");
      }
      const current = this.sample();
      const resetPeak = this.peakFd === null ? null : readResetMemoryPeak(this.peakFd, this.scratch);
      const exact = resetPeak !== null && resetPeak >= (this.sampledPeak ?? 0);
      const peak = exact ? resetPeak : this.sampledPeak;
      const closing = readLimits(scope, this.limit, this.memory);
      if (cgroupStamp(scope.group) !== scope.stamp) return unavailableTaskCgroup("ownership_unverified");
      const quota = stable(limits.quota, closing.quota);
      const hard = stable(limits.hard, closing.hard);
      const high = stable(limits.high, closing.high);
      return {
        reason: null, usage_usec: usage, nr_throttled: throttle?.count ?? null, throttled_usec: throttle?.usec ?? null,
        cpu_quota_state: quota?.state ?? "unknown", cpu_quota_usec: quota?.value?.amount ?? null,
        cpu_period_usec: quota?.value?.period ?? null, cpuset_effective_count: stable(limits.cpuset, closing.cpuset),
        memory_reason: !this.memory ? "configured_off" : peak === null ? "controller_unavailable" : null,
        memory_baseline_bytes: this.baseline, memory_current_bytes: current, memory_peak_bytes: peak,
        peak_method: peak === null ? null : exact ? "exact" : "sampled_lower_bound",
        memory_max_state: this.memory ? hard?.state ?? "unknown" : null, memory_max_bytes: hard?.value ?? null,
        memory_high_state: this.memory ? high?.state ?? "unknown" : null, memory_high_bytes: high?.value ?? null,
      };
    } catch {
      return unavailableTaskCgroup("counter_unavailable");
    } finally {
      if (this.peakFd !== null) {
        try { closeSync(this.peakFd); }
        catch { writeEventLine({ event: "task_cgroup_peak_descriptor_close_failed" }); }
        this.peakFd = null;
      }
    }
  }
}
