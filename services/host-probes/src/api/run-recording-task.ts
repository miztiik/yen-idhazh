/** Give a workflow command one private machine listener without coupling its exit to telemetry. */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import type { TaskPerformanceExecution } from "@idhazh/task-performance/config";
import { loadConfig } from "../config";
import type { ProbeConfig } from "../config";
import { prepareTaskCgroup, retireTaskCgroup, taskCgroupCommand } from "../task-cgroup/own-task-cgroup";
import { readTaskCgroupSource, TASK_CGROUP_ENV } from "../task-cgroup/task-cgroup-source";
import type { TaskCgroupScope, TaskCgroupWork } from "../task-cgroup/task-cgroup-source";
import { captureProcessPin } from "../task-profile/process-stat";
import type { OwnedProcess } from "../task-profile/profile-schema";
import { superviseMachineApiTask } from "./supervise-machine-api-task";

type RecordingScope = {
  execution: TaskPerformanceExecution;
  memoryEnabled: boolean;
  retainServerEvidence?: (directory: string, run: { run_id: string; attempt: number }) => Promise<void>;
};
type OwnedRecording = {
  origin: string; stateRoot: string; timeoutMs: number; maxResponseBytes: number; signal: AbortSignal;
  pins: { machine_api: OwnedProcess | null; command_supervisor: OwnedProcess | null };
};

function warn(stage: string, error: unknown) {
  const code = error instanceof Error && "code" in error && typeof error.code === "string"
    && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "MACHINE_RECORDING_UNAVAILABLE";
  console.error(`::warning title=Task Performance::${stage}: ${code}`);
}

export async function withMachineRecording<T>(input: {
  root: string; env: NodeJS.ProcessEnv; scope: RecordingScope; signal?: AbortSignal;
  taskCgroup?: TaskCgroupScope;
  request: (listener: OwnedRecording) => Promise<T>;
}): Promise<T> {
  const { root, env } = input;
  const task_performance = TaskPerformanceExecutionSchema.parse(input.scope.execution);
  const [server, probes] = await Promise.all([
    loadHonoSettings(root, "machine"), loadConfig(join(root, "config", "host-probes.json")),
  ]);
  const privateDir = await mkdtemp(join(root, "backend", "var", "machine-task-"));
  const directory = relative(root, privateDir).replaceAll("\\", "/");
  const stateRoot = `${directory}/state`;
  const run = {
    run_id: env.GITHUB_RUN_ID ?? task_performance.run_id, attempt: task_performance.attempt,
    started_at: new Date().toISOString(), context: createRootContext(),
  };
  let request: Promise<T> | undefined;
  try {
    return await superviseMachineApiTask({
      root, ...(input.signal === undefined ? {} : { signal: input.signal }),
      startup: {
        group: "machine", nonce: randomUUID(), server, directory, state_root: stateRoot, task_performance,
        task_profile_memory_enabled: input.scope.memoryEnabled,
        ...(input.taskCgroup === undefined ? {} : { task_cgroup: input.taskCgroup }),
        run,
      },
      request: (origin, signal, ready) => request = input.request({
        origin, signal, stateRoot,
        timeoutMs: Math.max(server.supervision.readiness_timeout_ms, probes.task_profile.lifecycle_timeout_ms),
        maxResponseBytes: probes.max_request_body_bytes * (probes.task_profile.max_retained_samples + 1),
        pins: {
          machine_api: captureProcessPin(ready.pid, probes.max_proc_bytes),
          command_supervisor: captureProcessPin(process.pid, probes.max_proc_bytes),
        },
      }),
    });
  } finally {
    // A listener can exit while its caller is still using the private state.
    if (request !== undefined) await Promise.allSettled([request]);
    try { await input.scope.retainServerEvidence?.(directory, run); }
    catch (error) { warn("could not retain the server observation", error); }
    try { await rm(privateDir, { recursive: true }); }
    catch (error) { warn("private state cleanup failed", error); }
  }
}

export async function runRecordingTask(input: {
  root: string; env: NodeJS.ProcessEnv; command: readonly string[];
  configure: () => (RecordingScope & { taskCgroup?: TaskCgroupWork }) | undefined
    | Promise<(RecordingScope & { taskCgroup?: TaskCgroupWork }) | undefined>;
}): Promise<number> {
  const { root, command } = input;
  if (command.length === 0) throw new Error("A trusted workflow command is required");
  const env = { ...input.env };
  delete env.IDHAZH_MACHINE_API_ORIGIN;
  delete env.IDHAZH_MACHINE_API_STATE_ROOT;
  delete env.IDHAZH_MACHINE_API_TIMEOUT_MS;
  delete env.IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES;
  delete env.IDHAZH_MACHINE_PROCESS_PINS;
  delete env[TASK_CGROUP_ENV];
  let taskCgroup: TaskCgroupScope | undefined;
  let ownGroupConfig: ProbeConfig | undefined;
  const cancellation = new AbortController();
  let signalChild: ((signal: NodeJS.Signals) => void) | undefined;
  let commandExit: Promise<number> | undefined;
  let cancelledExit: number | undefined;
  const stop = (signal: "SIGINT" | "SIGTERM", exitCode: number) => {
    if (signalChild !== undefined) signalChild(signal);
    else {
      cancelledExit ??= exitCode;
      cancellation.abort(new Error("Workflow stopped before work started"));
    }
  };
  const interrupt = () => stop("SIGINT", 130);
  const terminate = () => stop("SIGTERM", 143);
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  const execute = (settings: Record<string, string> = {}) => {
    if (commandExit !== undefined) return commandExit;
    if (cancelledExit !== undefined) return Promise.resolve(cancelledExit);
    commandExit = (async () => {
      const argv = taskCgroup === undefined ? [...command] : taskCgroupCommand(taskCgroup.source, command);
      const owned = Bun.spawn(argv, {
        cwd: root, env: {
          ...env, ...settings, ...(taskCgroup === undefined ? {} : { [TASK_CGROUP_ENV]: taskCgroup.source }),
        }, stdin: "inherit", stdout: "inherit", stderr: "inherit",
      });
      signalChild = signal => { if (owned.exitCode === null) owned.kill(signal); };
      const code = await owned.exited;
      if (owned.signalCode === "SIGINT") return 130;
      if (owned.signalCode === "SIGTERM") return 143;
      return code;
    })();
    return commandExit;
  };
  try {
    try {
      const scope = await input.configure();
      if (scope !== undefined && !cancellation.signal.aborted) {
        if (scope.taskCgroup === "council-judge") {
          try {
            ownGroupConfig = await loadConfig(join(root, "config", "host-probes.json"));
            taskCgroup = { work: scope.taskCgroup, source: prepareTaskCgroup(ownGroupConfig, env, scope.memoryEnabled) };
          } catch {
            taskCgroup = { work: scope.taskCgroup, source: "setup_failed" };
          }
        } else if (scope.taskCgroup === "digest-work") {
          taskCgroup = { work: scope.taskCgroup, source: readTaskCgroupSource(input.env[TASK_CGROUP_ENV]) };
        }
        return await withMachineRecording({
          root, env, scope, signal: cancellation.signal,
          ...(taskCgroup === undefined ? {} : { taskCgroup }),
          request: ({ origin, stateRoot, timeoutMs, maxResponseBytes, pins }) => execute({
            IDHAZH_MACHINE_API_ORIGIN: origin,
            IDHAZH_MACHINE_API_STATE_ROOT: stateRoot,
            IDHAZH_MACHINE_API_TIMEOUT_MS: String(timeoutMs),
            IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: String(maxResponseBytes),
            IDHAZH_MACHINE_PROCESS_PINS: JSON.stringify(pins),
          }),
        });
      }
    } catch (error) {
      if (cancelledExit === undefined) {
        warn(commandExit === undefined ? "listener unavailable before work" : "listener failed after work started", error);
      }
    }
    return await execute();
  } finally {
    if (ownGroupConfig !== undefined && taskCgroup !== undefined) {
      retireTaskCgroup(ownGroupConfig, env, taskCgroup.source);
    }
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}

if (import.meta.main) {
  const [days, runId, attempt, pipeline, shard, gitSha, memory, ...args] = Bun.argv.slice(2);
  const digestWork = args[0] === "--digest-work-cgroup";
  const command = digestWork ? args.slice(1) : args;
  const env = process.env;
  process.exitCode = await runRecordingTask({
    root: process.cwd(), env, command,
    configure: () => {
      if (memory !== "on" && memory !== "off") throw new Error("Invalid resolved memory selection");
      return {
        execution: TaskPerformanceExecutionSchema.parse({
          run_id: runId, attempt: Number(attempt), pipeline_name: pipeline, shard: Number(shard),
          git_sha: gitSha, accounting_days: days?.split(","),
          ...(env.GITHUB_JOB === undefined ? {} : { runner_job: env.GITHUB_JOB }),
        }),
        memoryEnabled: memory === "on",
        ...(digestWork ? { taskCgroup: "digest-work" as const } : {}),
      };
    },
  });
}
