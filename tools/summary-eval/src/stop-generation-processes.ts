/** Confirm generation-process exit from the named PID files before loading either evaluator. */
import { realpathSync, statSync, unlinkSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type { PipelineError } from "./contracts/summary-eval-artifacts.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import { readBoundedFileBytes } from "./write-atomic-result";

const STOP_PROCESS = fileURLToPath(new URL("../stop-linux-process.py", import.meta.url));

async function stopSinglePidFile(
  root: string,
  pidFilePath: string,
  settings: WorkflowSettings,
  signal?: AbortSignal,
): Promise<void> {
  const resolvedRoot = realpathSync(root);
  const targetPath = realpathSync(resolve(resolvedRoot, pidFilePath));
  const rel = relative(resolvedRoot, targetPath);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !statSync(targetPath).isFile()) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  const text = readBoundedFileBytes(targetPath, settings.control_max_bytes).toString("utf8").trim();
  const pid = Number(text);
  if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  signal?.throwIfAborted();
  const child = Bun.spawn([
    "python", STOP_PROCESS, String(pid),
    String(settings.native_shutdown_timeout_ms), String(settings.native_forced_stop_ms),
  ], {
    cwd: resolvedRoot,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    ...(signal === undefined ? {} : { signal }),
  });
  if (await child.exited !== 0) {
    throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup");
  }
  unlinkSync(targetPath);
}

export async function stopGenerationProcesses(
  root: string,
  pidFiles: readonly string[],
  settings: WorkflowSettings,
  signal?: AbortSignal,
): Promise<PipelineError[]> {
  const errors: PipelineError[] = [];
  for (const pidFile of pidFiles) {
    if (signal?.aborted) {
      errors.push(new WorkflowError("TASK_CANCELLED", "cleanup").error);
      break;
    }
    try {
      await stopSinglePidFile(root, pidFile, settings, signal);
    } catch {
      const code = signal?.aborted ? "TASK_CANCELLED" : "SERVICE_STOP_FAILED";
      errors.push(new WorkflowError(code, "cleanup").error);
    }
  }
  return errors;
}
