/** Give a workflow command one private machine listener without coupling its exit to telemetry. */
import { join } from "node:path";
import { TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import type { TaskPerformanceExecution } from "@idhazh/task-performance/config";
import { loadConfig } from "../config";
import type { ProbeConfig } from "../config";
import { prepareTaskCgroup, retireTaskCgroup, taskCgroupCommand } from "../task-cgroup/own-task-cgroup";
import { readTaskCgroupSource, TASK_CGROUP_ENV } from "../task-cgroup/task-cgroup-source";
import type { TaskCgroupScope, TaskCgroupWork } from "../task-cgroup/task-cgroup-source";
import { captureProcessPin } from "../task-profile/process-stat";
import type { OwnedProcess } from "../task-profile/profile-schema";
import { openCommandRun, withoutMachineApiEnv } from "./run-owned-command";
import { readFailureCode, withMachineListener } from "./with-machine-listener";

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
  console.error(`::warning title=Task Performance::${stage}: ${readFailureCode(error, "MACHINE_RECORDING_UNAVAILABLE")}`);
}

export async function withMachineRecording<T>(input: {
  root: string; env: NodeJS.ProcessEnv; scope: RecordingScope; signal?: AbortSignal;
  taskCgroup?: TaskCgroupScope;
  request: (listener: OwnedRecording) => Promise<T>;
}): Promise<T> {
  const task_performance = TaskPerformanceExecutionSchema.parse(input.scope.execution);
  return withMachineListener({
    root: input.root, ...(input.signal === undefined ? {} : { signal: input.signal }),
    run: { run_id: input.env.GITHUB_RUN_ID ?? task_performance.run_id, attempt: task_performance.attempt },
    recording: {
      task_performance, task_profile_memory_enabled: input.scope.memoryEnabled,
      ...(input.taskCgroup === undefined ? {} : { task_cgroup: input.taskCgroup }),
    },
    ...(input.scope.retainServerEvidence === undefined ? {} : { retainServerEvidence: input.scope.retainServerEvidence }),
    warn,
    request: ({ origin, stateRoot, signal, ready, server, probes }) => input.request({
      origin, signal, stateRoot,
      timeoutMs: Math.max(server.supervision.readiness_timeout_ms, probes.task_profile.lifecycle_timeout_ms),
      maxResponseBytes: probes.max_request_body_bytes * (probes.task_profile.max_retained_samples + 1),
      pins: {
        machine_api: captureProcessPin(ready.pid, probes.max_proc_bytes),
        command_supervisor: captureProcessPin(process.pid, probes.max_proc_bytes),
      },
    }),
  });
}

export async function runRecordingTask(input: {
  root: string; env: NodeJS.ProcessEnv; command: readonly string[];
  configure: () => (RecordingScope & { taskCgroup?: TaskCgroupWork }) | undefined
    | Promise<(RecordingScope & { taskCgroup?: TaskCgroupWork }) | undefined>;
}): Promise<number> {
  const { root, command } = input;
  if (command.length === 0) throw new Error("A trusted workflow command is required");
  const env = withoutMachineApiEnv(input.env);
  delete env[TASK_CGROUP_ENV];
  let taskCgroup: TaskCgroupScope | undefined;
  let ownGroupConfig: ProbeConfig | undefined;
  const run = openCommandRun({ root, env });
  const execute = (settings: Record<string, string> = {}) => run.execute(
    taskCgroup === undefined ? command : taskCgroupCommand(taskCgroup.source, command),
    { ...settings, ...(taskCgroup === undefined ? {} : { [TASK_CGROUP_ENV]: taskCgroup.source }) },
  );
  try {
    try {
      const scope = await input.configure();
      if (scope !== undefined && !run.signal.aborted) {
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
          root, env, scope, signal: run.signal,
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
      if (run.cancelledExit === undefined) {
        warn(run.started ? "listener failed after work started" : "listener unavailable before work", error);
      }
    }
    return await execute();
  } finally {
    if (ownGroupConfig !== undefined && taskCgroup !== undefined) {
      retireTaskCgroup(ownGroupConfig, env, taskCgroup.source);
    }
    run.release();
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
