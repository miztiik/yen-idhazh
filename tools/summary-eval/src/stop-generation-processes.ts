/** How is recorded generation process exit confirmed from PID files before loading evaluators? */
import { closeSync, openSync, readFileSync, readSync, unlinkSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type { PipelineError } from "./contracts/summary-eval-artifacts.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";

export interface ProcessTerminator {
  readonly platform?: NodeJS.Platform;
  isAlive(pid: number, expectedStartTicks: string | null): boolean;
  readStartTicks(pid: number, maxBytes: number): string | null;
  sendSignal(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
}

function parseLinuxStatRecord(statContent: string): { state: string; startTicks: string } | null {
  const closeParen = statContent.lastIndexOf(")");
  if (closeParen < 0) return null;
  const rest = statContent.slice(closeParen + 1).trim().split(/\s+/);
  const state = rest[0];
  const startTicks = rest[19];
  if (!state || !startTicks || !/^[0-9]+$/.test(startTicks)) return null;
  return { state, startTicks };
}

export const defaultLinuxProcessTerminator: ProcessTerminator = {
  platform: process.platform,
  readStartTicks(pid, maxBytes) {
    try {
      const content = readFileSync(`/proc/${pid}/stat`, "utf8");
      if (Buffer.byteLength(content, "utf8") > maxBytes) {
        throw new Error("Oversized /proc stat");
      }
      const parsed = parseLinuxStatRecord(content);
      if (parsed === null || parsed.state === "Z") return null;
      return parsed.startTicks;
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ESRCH")) {
        return null;
      }
      throw error;
    }
  },
  isAlive(pid, expectedStartTicks) {
    try {
      const content = readFileSync(`/proc/${pid}/stat`, "utf8");
      const parsed = parseLinuxStatRecord(content);
      if (parsed === null || parsed.state === "Z") return false;
      return expectedStartTicks === null || parsed.startTicks === expectedStartTicks;
    } catch {
      return false;
    }
  },
  sendSignal(pid, sig) {
    try {
      process.kill(pid, sig);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) {
        throw error;
      }
    }
  },
};

function readBoundedPidFile(root: string, pidFilePath: string, maxBytes: number): { targetPath: string; pid: number } {
  const resolvedRoot = resolve(root);
  const targetPath = resolve(resolvedRoot, pidFilePath);
  const rel = relative(resolvedRoot, targetPath);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  const fd = openSync(targetPath, "r");
  const buf = Buffer.allocUnsafe(maxBytes + 1);
  let bytesRead = 0;
  try {
    while (bytesRead < buf.length) {
      const count = readSync(fd, buf, bytesRead, buf.length - bytesRead, null);
      if (count === 0) break;
      bytesRead += count;
    }
  } finally {
    closeSync(fd);
  }
  if (bytesRead > maxBytes) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  const text = buf.subarray(0, bytesRead).toString("utf8").trim();
  if (!/^[0-9]+$/.test(text)) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  const pid = Number(text);
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  return { targetPath, pid };
}

async function waitForExit(
  terminator: ProcessTerminator,
  pid: number,
  startTicks: string | null,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (!terminator.isAlive(pid, startTicks)) return true;
    const remaining = Math.max(0, deadline - performance.now());
    if (remaining > 0) {
      await sleep(Math.min(pollIntervalMs, remaining));
    }
  }
  return !terminator.isAlive(pid, startTicks);
}

export async function stopSinglePidFile(
  root: string,
  pidFilePath: string,
  settings: WorkflowSettings,
  terminator: ProcessTerminator = defaultLinuxProcessTerminator,
): Promise<void> {
  if ((terminator.platform ?? process.platform) !== "linux") {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  const { targetPath, pid } = readBoundedPidFile(root, pidFilePath, settings.control_max_bytes);
  const startTicks = terminator.readStartTicks(pid, settings.control_max_bytes);
  if (startTicks === null) {
    unlinkSync(targetPath);
    return;
  }
  terminator.sendSignal(pid, "SIGTERM");
  const graceful = await waitForExit(
    terminator,
    pid,
    startTicks,
    settings.native_shutdown_timeout_ms,
    settings.poll_interval_ms,
  );
  if (!graceful) {
    terminator.sendSignal(pid, "SIGKILL");
    const forced = await waitForExit(
      terminator,
      pid,
      startTicks,
      settings.native_forced_stop_ms,
      settings.poll_interval_ms,
    );
    if (!forced) {
      throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
    }
  }
  unlinkSync(targetPath);
}

export async function stopGenerationProcesses(
  root: string,
  pidFiles: readonly string[],
  settings: WorkflowSettings,
  terminator: ProcessTerminator = defaultLinuxProcessTerminator,
): Promise<PipelineError[]> {
  const errors: PipelineError[] = [];
  for (const pidFile of pidFiles) {
    try {
      await stopSinglePidFile(root, pidFile, settings, terminator);
    } catch (error) {
      errors.push(
        error instanceof WorkflowError
          ? error.error
          : new WorkflowError("SERVICE_STOP_FAILED", "cleanup").error,
      );
    }
  }
  return errors;
}
