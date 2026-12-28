/** Create and retire only this task's child cgroup, without adjusting any resource ceilings. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmdirSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadConfig } from "../config";
import type { ProbeConfig } from "../config";
import { cgroupStamp, cgroupView, locateTaskCgroup } from "./locate-task-cgroup";
import { readCgroupToken, readTaskCgroupSource, TASK_CGROUP_ENV } from "./task-cgroup-source";
import type { TaskCgroupSource } from "./task-cgroup-source";

type Settings = Pick<ProbeConfig, "task_profile" | "task_cgroup" | "max_proc_bytes">;
type PrivilegedOperation = "/usr/bin/mkdir" | "/usr/bin/rmdir" | "/usr/bin/chown";

function hosted(env: NodeJS.ProcessEnv): boolean {
  return env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted";
}

function runHosted(config: Settings, operation: PrivilegedOperation, args: string[]): boolean {
  return spawnSync("/usr/bin/sudo", ["-n", "--", operation, "--", ...args], {
    env: { PATH: "/usr/bin:/bin" }, stdio: "ignore", timeout: config.task_profile.lifecycle_timeout_ms,
  }).status === 0;
}

function denied(error: unknown): boolean {
  return error instanceof Error && "code" in error && ["EACCES", "EPERM", "EROFS"].includes(String(error.code));
}

export function prepareTaskCgroup(config: Settings, env: NodeJS.ProcessEnv, memory: boolean): TaskCgroupSource {
  if (!config.task_cgroup.enabled) return "configured_off";
  const uid = process.getuid?.();
  if (process.platform !== "linux" || uid === undefined) return "unsupported_platform";
  if (uid === 0) return "setup_denied";
  let view;
  try { view = cgroupView(config.max_proc_bytes, config.task_cgroup.max_ancestors - 1); }
  catch { return "cgroup_view_unavailable"; }
  if (view === null) return "cgroup_view_unavailable";
  const name = `idhazh-task-${randomUUID().replaceAll("-", "")}`;
  const directory = posix.join(view.directory, name);
  const useHosted = hosted(env);
  try { mkdirSync(directory); }
  catch (error) {
    if (!denied(error)) return "setup_failed";
    if (!useHosted || !runHosted(config, "/usr/bin/mkdir", [directory])) return "setup_denied";
  }
  try {
    // Only this group's peak reset file is optionally delegated; the host and parent stay untouched.
    if (memory && useHosted) runHosted(config, "/usr/bin/chown", [String(uid), `${directory}/memory.peak`]);
    return readTaskCgroupSource(`${useHosted ? "hosted" : "direct"}:${name}:${cgroupStamp(directory)}`);
  } catch {
    retireDirectory(config, directory, useHosted);
    return "setup_failed";
  }
}

function retireDirectory(config: Settings, directory: string, useHosted: boolean) {
  try { rmdirSync(directory); }
  catch (error) {
    if (!(denied(error) && useHosted && runHosted(config, "/usr/bin/rmdir", [directory]))) {
      writeLogLine("::warning title=Task cgroup::owned group could not be retired");
    }
  }
}

export function retireTaskCgroup(config: Settings, env: NodeJS.ProcessEnv, source: TaskCgroupSource): void {
  const token = readCgroupToken(source);
  if (token === null) return;
  try {
    const target = locateTaskCgroup(source, config.max_proc_bytes, config.task_cgroup.max_ancestors);
    if (target === null) throw new Error("Group identity changed");
    retireDirectory(config, target.group, token.hosted && hosted(env));
  } catch {
    writeLogLine("::warning title=Task cgroup::owned group could not be reverified for retirement");
  }
}

export function taskCgroupCommand(source: TaskCgroupSource, command: readonly string[]): string[] {
  return process.platform === "linux" && readCgroupToken(source) !== null
    ? ["/bin/bash", fileURLToPath(new URL("./enter-task-cgroup.sh", import.meta.url)), ...command]
    : [...command];
}

if (import.meta.main) {
  const [operation, memory] = Bun.argv.slice(2);
  const config = await loadConfig();
  if (operation === "prepare" && (memory === "on" || memory === "off")) {
    const source = prepareTaskCgroup(config, process.env, memory === "on");
    if (readCgroupToken(source) === null) writeLogLine(`::warning title=Task cgroup::${source}`);
    process.stdout.write(`${TASK_CGROUP_ENV}=${source}\n`);
  } else if (operation === "retire" && memory === undefined) {
    retireTaskCgroup(config, process.env, readTaskCgroupSource(process.env[TASK_CGROUP_ENV]));
  } else throw new Error("Expected prepare on|off or retire");
}
