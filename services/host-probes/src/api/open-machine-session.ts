/** How does one machine listener serve one opening fingerprint and the timed tasks after it? */
import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, resolve } from "node:path";
import { writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { TaskPerformanceMeasurementSchema, TaskPerformanceRow } from "@idhazh/common-contracts";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import {
  RECORD_TASK_PERFORMANCE_PATH,
  RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import type { z } from "zod";
import { loadConfig as loadProbeConfig } from "../config";
import type { TaskOutcome } from "../task-profile/profile-schema";
import { captureMachineFingerprint, fingerprintWriter, verifyHostFingerprintFile } from "./capture-host-fingerprint";
import type { MachineTelemetryExecution, RecordedOpening } from "./capture-host-fingerprint";
import { openTaskProfile } from "./profile-machine-task";
import type { CloseTaskProfile, ProfileCells } from "./profile-machine-task";
import { superviseMachineApiTask } from "./supervise-machine-api-task";

/** `machine-only`: the task's work runs in child processes, so this process's own CPU and memory are not the task's. */
export type ProcessProfileScope = "machine-and-process" | "machine-only";

/** `disabled`: no profile was asked for, or none can be taken here. */
export type ProcessProfileStatus = "recorded" | "disabled" | "failed";

/** The identity every reading of one session shares. The opening and each task add their own name. */
export type MachineSessionExecution = Omit<MachineTelemetryExecution, "task_name">;

export type TimedTask<T> = {
  result: T | undefined;
  taskError: { cause: unknown } | undefined;
  performanceFiles: PersistedLedgerFile[];
  /** The reading Task Performance recorded, or null when its ledger is not active. */
  performanceRow: TaskPerformanceRow | null;
  profileStatus: ProcessProfileStatus;
};

export type TimedTaskInput<T> = {
  task_name: string;
  /** The opening's unit the reading links to, or null when there is no opening. */
  hostUnitId: string | null;
  /** Given, this process is profiled while the task runs and the reading carries its CPU and memory. Linux only. */
  profile?: ProcessProfileScope | undefined;
  signal?: AbortSignal | undefined;
  /** What a returned value counts as, `success` when left out. A thrown task is `error` and an aborted one `cancelled`. */
  outcomeOf?: ((result: T) => TaskOutcome) | undefined;
  executeTask: (signal: AbortSignal) => Promise<T>;
};

export type MachineSession = {
  /**
   * Capture the fingerprint under `task_name` and verify the file it wrote. Undefined when fingerprints are switched
   * off. It throws when it cannot, and the caller says what a failed opening means.
   */
  captureOpening: (task_name: string, signal?: AbortSignal) => Promise<RecordedOpening | undefined>;
  /**
   * Run `executeTask` once, time it and record its reading. What the task throws is returned as `taskError`. It throws
   * when the reading cannot be recorded, and it does not run the task once the listener or `signal` has stopped.
   */
  timeTask: <T>(task: TimedTaskInput<T>) => Promise<TimedTask<T>>;
  /** File a reading the caller took itself, such as a model server's totals, under `task_name`. */
  recordMeasurement: (task_name: string, measurement: Measurement) => Promise<PersistedLedgerFile[]>;
};

type Measurement = z.input<typeof TaskPerformanceMeasurementSchema>;

type Listener = {
  origin: string;
  signal: AbortSignal;
  configRoot: string;
  stateRoot: string;
  date: string;
  run: ServerRun;
  execution: MachineSessionExecution;
  recordTimeoutMs: number;
};

// A measurement that fails says so and leaves the task's own outcome as it was.
export function reportMachineTelemetryFailure(event: string, reading: { run_id: string; task_name: string }, error: unknown): void {
  writeEventLine({
    event,
    run_id: reading.run_id,
    task_name: reading.task_name,
    reason: error instanceof Error ? error.message : "unknown_error",
  });
}

function toCheckoutRelativePosix(root: string, target: string): string {
  const resolved = isAbsolute(target) ? resolve(target) : resolve(root, target);
  const rel = relative(resolve(root), resolved).replaceAll("\\", "/");
  return PrivatePathSchema.parse(rel === "" ? "." : rel);
}

function within(listener: Listener, signal: AbortSignal | undefined): AbortSignal {
  return signal === undefined ? listener.signal : AbortSignal.any([listener.signal, signal]);
}

async function captureSessionOpening(listener: Listener, task_name: string, signal?: AbortSignal): Promise<RecordedOpening | undefined> {
  const { configRoot, stateRoot, date } = listener;
  const opening: MachineTelemetryExecution = { ...listener.execution, task_name };
  const response = await captureMachineFingerprint({
    configRoot, origin: listener.origin, date, writer: fingerprintWriter(opening),
    pid: process.pid, signal: within(listener, signal), context: listener.run.context,
  });
  if (response?.status !== "written") return undefined;
  const receipt = response.files[0];
  if (receipt === undefined) throw new Error("Host fingerprint API reported written without a file receipt");
  const verified = await verifyHostFingerprintFile({ stateRoot, configRoot, date, execution: opening, receipt });
  return { file: receipt, hostUnitId: verified.unit_id };
}

async function timeSessionTask<T>(listener: Listener, task: TimedTaskInput<T>): Promise<TimedTask<T>> {
  const { execution, run } = listener;
  const taskSignal = within(listener, task.signal);
  const reading = { run_id: execution.run_id, task_name: task.task_name };
  let result: T | undefined;
  let taskError: { cause: unknown } | undefined;
  let profileStatus: ProcessProfileStatus = "disabled";
  let performanceFiles: PersistedLedgerFile[] = [];
  let performanceRow: TaskPerformanceRow | null = null;

  let closeProfile: CloseTaskProfile | undefined;
  if (task.profile !== undefined && process.platform === "linux" && !taskSignal.aborted) {
    try {
      closeProfile = await openTaskProfile({
        origin: listener.origin, pid: process.pid, context: run.context, signal: taskSignal,
        config: await loadProbeConfig(join(listener.configRoot, "host-probes.json")),
        identity: { run_id: execution.run_id, pipeline_name: execution.pipeline_name, task_name: task.task_name },
      });
    } catch (error) {
      profileStatus = "failed";
      reportMachineTelemetryFailure("machine_telemetry_task_profile_failed", reading, error);
    }
  }

  // Time only the guarded task, excluding listener startup, host fingerprinting and profile commands.
  const stopTimer = startTaskTimer();
  try {
    taskSignal.throwIfAborted();
    result = await task.executeTask(taskSignal);
  } catch (cause) {
    taskError = { cause };
  } finally {
    const elapsed = stopTimer();
    const outcome: TaskOutcome = task.signal?.aborted
      ? "cancelled"
      : taskError === undefined
        ? task.outcomeOf?.(result as T) ?? "success"
        : "error";
    let cells: ProfileCells | undefined;
    if (closeProfile !== undefined) {
      try {
        cells = await closeProfile(outcome, listener.signal);
        if (task.profile === "machine-only") cells = { ...cells, worker_rss_peak_kib: null, worker_cpu_time_ms: null };
        profileStatus = "recorded";
      } catch (error) {
        profileStatus = "failed";
        reportMachineTelemetryFailure("machine_telemetry_task_profile_failed", reading, error);
      }
    }
    const recordSignal = AbortSignal.any([listener.signal, AbortSignal.timeout(listener.recordTimeoutMs)]);
    try {
      const recorded = await postMeasurement(listener, task.task_name, {
        task_kind: "workflow-task",
        outcome,
        ...elapsed,
        ...cells,
        host_unit_id: task.hostUnitId,
      }, recordSignal);
      performanceFiles = [...recorded.files];
      performanceRow = recorded.row;
    } catch (error) {
      if (taskError !== undefined) {
        throw new AggregateError([taskError.cause, error], "Task execution and performance recording failed");
      }
      throw error;
    }
  }
  return { result, taskError, performanceFiles, performanceRow, profileStatus };
}

async function postMeasurement(listener: Listener, task_name: string, measurement: Measurement, signal: AbortSignal) {
  const { execution, run } = listener;
  const response = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, listener.origin), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...writeTraceContext(run.context) },
    body: JSON.stringify({
      date: listener.date,
      writer: {
        run_id: execution.run_id,
        attempt: execution.attempt,
        pipeline_name: execution.pipeline_name,
        task_name,
        shard: execution.shard,
        git_sha: execution.git_sha,
      },
      measurement,
    }),
    redirect: "error",
    timeout: false,
    signal,
  } satisfies RequestInit & { timeout: false; signal: AbortSignal });
  if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
    await response.body?.cancel();
    throw new Error(`Task Performance API returned HTTP ${response.status}`);
  }
  return RecordTaskPerformanceResponseSchema.parse(await response.json());
}

/** Start one machine listener, run `use` with a session on it and stop it, however `use` ends. */
export async function withMachineSession<R>(input: {
  root: string;
  /** The role's private folder and the listener's private state root. */
  directory: string;
  stateRoot: string;
  date: string;
  run: ServerRun;
  execution: MachineSessionExecution;
  /**
   * Set, a listener that stops early still waits for `use` to settle before this rejects, so no task is left running.
   * Unset, this rejects at once and `use` runs on unobserved.
   */
  awaitRequestSettlement?: boolean;
  use: (session: MachineSession) => Promise<R>;
}): Promise<R> {
  const root = resolve(input.root);
  const stateRoot = resolve(input.stateRoot);
  const { date, run, execution } = input;
  const machineServer = await loadHonoSettings(root, "machine");

  return superviseMachineApiTask({
    root,
    startup: {
      group: "machine",
      nonce: randomUUID(),
      server: machineServer,
      directory: toCheckoutRelativePosix(root, input.directory),
      state_root: toCheckoutRelativePosix(root, stateRoot),
      registry_path: "config/ledgers.json",
      run,
      task_performance: {
        run_id: execution.run_id,
        attempt: execution.attempt,
        pipeline_name: execution.pipeline_name,
        shard: execution.shard,
        git_sha: execution.git_sha,
        ...(execution.job === null ? {} : { runner_job: execution.job }),
        accounting_days: [date],
      },
    },
    ...(input.awaitRequestSettlement === undefined ? {} : { awaitRequestSettlement: input.awaitRequestSettlement }),
    request: (origin, signal) => {
      const listener: Listener = {
        origin, signal, configRoot: join(root, "config"), stateRoot, date, run, execution,
        recordTimeoutMs: machineServer.supervision.readiness_timeout_ms,
      };
      return input.use({
        captureOpening: (task_name, openingSignal) => captureSessionOpening(listener, task_name, openingSignal),
        timeTask: task => timeSessionTask(listener, task),
        recordMeasurement: async (task_name, measurement) => {
          const recordSignal = AbortSignal.any([listener.signal, AbortSignal.timeout(listener.recordTimeoutMs)]);
          return [...(await postMeasurement(listener, task_name, measurement, recordSignal)).files];
        },
      });
    },
  });
}
