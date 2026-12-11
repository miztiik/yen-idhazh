/** Read the private group's v2 counters and the unchanged hierarchy's applicable limits. */
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { posix } from "node:path";
import { readLinuxFile } from "../probe/proc-reader";
import { CGROUP2_MOUNT } from "./locate-task-cgroup";
import type { TaskCgroupLocation } from "./locate-task-cgroup";

export function kernelCount(raw: string | null): number | null {
  const value = raw?.trim();
  return value !== undefined && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

export function readCpuStat(group: string, limit: number) {
  const lines = readLinuxFile(`${group}/cpu.stat`, limit).value?.trim().split("\n") ?? [];
  function read(name: string) {
    const matches = lines.filter(line => line.startsWith(`${name} `));
    return matches.length === 1 ? kernelCount(matches[0]!.slice(name.length)) : null;
  }
  const usage = read("usage_usec");
  if (usage === null) return null;
  const count = read("nr_throttled");
  const throttled = read("throttled_usec");
  return { usage, throttle: count === null || throttled === null ? null : { count, throttled } };
}

function effectiveCpuCount(raw: string | null): number | null {
  if (raw === null) return null;
  let count = 0;
  let last = -1;
  for (const cell of raw.trim().split(",")) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(cell);
    if (match === null) return null;
    const first = Number(match[1]);
    const end = match[2] === undefined ? first : Number(match[2]);
    if (!Number.isSafeInteger(end) || first <= last || end < first) return null;
    count += end - first + 1;
    last = end;
  }
  return Number.isSafeInteger(count) ? count : null;
}

type Quota = { amount: number; period: number };
type Limit<T> = { state: "finite" | "unlimited" | "unknown"; value: T | null };

function inheritsController(group: string, limit: number, controller: string) {
  const control = readLinuxFile(`${posix.dirname(group)}/cgroup.subtree_control`, limit).value;
  return control !== null && !control.trim().split(/\s+/).includes(controller);
}

export function effectiveCpuset(scope: TaskCgroupLocation, limit: number): number | null {
  for (let group = scope.group; ; group = posix.dirname(group)) {
    const raw = readLinuxFile(`${group}/cpuset.cpus.effective`, limit);
    if (raw.reason !== "missing_file") return effectiveCpuCount(raw.value);
    if (group === CGROUP2_MOUNT || !inheritsController(group, limit, "cpuset")) return null;
  }
}

function readLimit<T>(
  scope: TaskCgroupLocation, limit: number, controller: "cpu" | "memory", file: string,
  parse: (raw: string) => T | null, tighter: (left: T, right: T) => boolean,
): Limit<T> {
  const unavailable = { state: "unknown", value: null } as const;
  if (!scope.fullHierarchy) return unavailable;
  let tightest: T | null = null;
  for (let group = scope.group; group !== CGROUP2_MOUNT; group = posix.dirname(group)) {
    const raw = readLinuxFile(`${group}/${file}`, limit);
    if (raw.reason === "missing_file") {
      if (!inheritsController(group, limit, controller)) return unavailable;
      continue;
    }
    if (raw.value === null) return unavailable;
    const value = raw.value.trim();
    if (value === "max" && controller === "memory") continue;
    if (/^max [1-9]\d*$/.test(value) && controller === "cpu" && kernelCount(value.split(" ")[1]!) !== null) continue;
    const ceiling = parse(value);
    if (ceiling === null) return unavailable;
    if (tightest === null || tighter(ceiling, tightest)) tightest = ceiling;
  }
  return { state: tightest === null ? "unlimited" : "finite", value: tightest };
}

export function cpuQuota(scope: TaskCgroupLocation, limit: number) {
  return readLimit<Quota>(scope, limit, "cpu", "cpu.max", raw => {
    const match = /^([1-9]\d*) ([1-9]\d*)$/.exec(raw);
    const amount = kernelCount(match?.[1] ?? null);
    const period = kernelCount(match?.[2] ?? null);
    return amount === null || period === null ? null : { amount, period };
  }, (a, b) => BigInt(a.amount) * BigInt(b.period) < BigInt(b.amount) * BigInt(a.period));
}

export function memoryLimit(scope: TaskCgroupLocation, limit: number, file: "memory.max" | "memory.high") {
  return readLimit(scope, limit, "memory", file, kernelCount, (a, b) => a < b);
}

export function resetMemoryPeak(group: string): number | null {
  let fd: number | undefined;
  try {
    fd = openSync(`${group}/memory.peak`, "r+");
    // On kernels that support it, a nonempty write resets only this open file's view.
    if (writeSync(fd, "0") === 1) return fd;
  } catch {
    // Older kernels and read-only files still support sampled current charge.
  }
  if (fd !== undefined) closeSync(fd);
  return null;
}

export function readResetMemoryPeak(fd: number, buffer: Buffer): number | null {
  try {
    const count = readSync(fd, buffer, 0, buffer.length, 0);
    return count < buffer.length ? kernelCount(buffer.toString("utf8", 0, count)) : null;
  } catch { return null; }
}
