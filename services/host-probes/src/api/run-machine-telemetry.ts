/** Capture a pinned host fingerprint and record terminal workflow-task performance over machine:8788, profiled when asked. */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  HOST_FINGERPRINT_PRODUCER,
  HOST_HARDWARE_VERSION,
  HostHardwareRowSchema,
  writeTraceContext,
} from "@idhazh/common-contracts";
import type { HostHardwareRow, WriterIdentity } from "@idhazh/common-contracts";
import { pinFingerprintTarget, requestFingerprint } from "@idhazh/host-fingerprints/client";
import {
  loadConfig as loadFingerprintConfig,
  loadSettings as loadFingerprintSettings,
} from "@idhazh/host-fingerprints/config";
import { PersistedLedgerFileSchema, readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import {
  RECORD_TASK_PERFORMANCE_PATH,
  RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { loadConfig as loadProbeConfig } from "../config";
import { openTaskProfile } from "./profile-machine-task";
import type { CloseTaskProfile, ProfileCells } from "./profile-machine-task";
import { superviseMachineApiTask } from "./supervise-machine-api-task";

export type MachineTelemetryExecution = {
  run_id: string;
  attempt: number;
  pipeline_name: string;
  task_name: string;
  shard: number;
  git_sha: string;
  job: string | null;
};

/** `linked`: this call captured nothing, because the runner's opening is an earlier call's to file. */
export type FingerprintCaptureStatus = "recorded" | "disabled" | "failed" | "linked";

/** The opening fingerprint as the machine wrote it and the caller verified it: the completed file, and the unit the task reading links to. */
export type RecordedOpening = { file: PersistedLedgerFile; hostUnitId: string };

/** `machine-only`: the task's work runs in child processes, so this process's own CPU and memory are not the task's. */
export type ProcessProfileScope = "machine-and-process" | "machine-only";

/** `disabled`: no profile was asked for, or none can be taken here. */
export type ProcessProfileStatus = "recorded" | "disabled" | "failed";

export type MachineTelemetryResult<T> = {
  result: T | undefined;
  taskError: { cause: unknown } | undefined;
  machineFiles: PersistedLedgerFile[];
  hostUnitId: string | null;
  fingerprintStatus: FingerprintCaptureStatus;
  profileStatus: ProcessProfileStatus;
};

const RegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string().min(1),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string().min(1),
      grain: z.string().min(1),
      prefix: z.array(z.string().min(1)).nullable(),
    })),
  })),
});

const HOST_CONTRACT = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };

function fingerprintWriter(execution: MachineTelemetryExecution): WriterIdentity {
  return { ...execution, producer: HOST_FINGERPRINT_PRODUCER };
}

export async function captureMachineFingerprint(input: {
  configRoot: string; origin: string; date: string; writer: WriterIdentity; pid: number; signal: AbortSignal;
}) {
  const [config, settings] = await Promise.all([
    loadFingerprintConfig(join(input.configRoot, "host-fingerprints.json")),
    loadFingerprintSettings(join(input.configRoot, "idhazh.json")),
  ]);
  if (!settings.observability.host_fingerprint) return undefined;
  const target = await pinFingerprintTarget(input.pid, config);
  return requestFingerprint(input.origin, { date: input.date, writer: input.writer, target }, config, settings, input.signal);
}

export async function loadHostFingerprintRegistration(configRoot: string): Promise<LedgerRegistration> {
  const raw = JSON.parse(await readFile(join(configRoot, "ledgers.json"), "utf8"));
  const registry = RegistrySchema.parse(raw);
  const matches = registry.families.flatMap(family =>
    family.ledgers
      .filter(ledger => ledger.name === "host-fingerprint")
      .map(ledger => ({ ...ledger, family: family.name, lifecycle_status: family.lifecycle_status })),
  );
  if (matches.length !== 1) {
    throw new Error("Expected exactly one registered ledger named host-fingerprint");
  }
  const entry = matches[0]!;
  if (entry.grain !== "raw-and-compact" || !entry.prefix || entry.prefix.length === 0) {
    throw new Error("Ledger host-fingerprint must be registered as raw-and-compact with a prefix");
  }
  return {
    name: entry.name,
    family: entry.family,
    grain: "raw-and-compact",
    prefix: entry.prefix,
    lifecycle_status: entry.lifecycle_status,
  };
}

function toCheckoutRelativePosix(root: string, target: string): string {
  const resolved = isAbsolute(target) ? resolve(target) : resolve(root, target);
  const rel = relative(resolve(root), resolved).replaceAll("\\", "/");
  return PrivatePathSchema.parse(rel === "" ? "." : rel);
}

export async function readVerifiedHostFingerprintFile(input: {
  stateRoot: string;
  configRoot: string;
  date: string;
  execution: MachineTelemetryExecution;
  receipt: PersistedLedgerFile;
}) {
  const receipt = PersistedLedgerFileSchema.required({ unit_id: true }).parse(input.receipt);
  const registration = await loadHostFingerprintRegistration(input.configRoot);
  if (receipt.covers !== input.date) {
    throw new Error("Host fingerprint receipt covers a different UTC day");
  }
  const writer = fingerprintWriter(input.execution);
  for await (const file of readPrivateRawDay<HostHardwareRow>(
    input.stateRoot,
    registration,
    input.date,
    HOST_CONTRACT,
  )) {
    if (
      file.receipt.path !== receipt.path
      || file.receipt.file_id !== receipt.file_id
      || file.receipt.unit_id !== receipt.unit_id
      || file.receipt.covers !== receipt.covers
      || file.receipt.content_sha256 !== receipt.content_sha256
      || file.receipt.row_count !== receipt.row_count
    ) {
      continue;
    }
    const row = file.rows[0]?.row;
    if (
      file.rows.length !== 1
      || row?.date !== input.date
      || !isDeepStrictEqual(file.envelope.identity, writer)
    ) {
      throw new Error("Host fingerprint Parquet differs from the current execution identity");
    }
    return { receipt, row };
  }

  throw new Error(`Host fingerprint receipt was not found under ${input.stateRoot}: ${receipt.path}`);
}

export async function verifyHostFingerprintFile(input: Parameters<typeof readVerifiedHostFingerprintFile>[0]) {
  return (await readVerifiedHostFingerprintFile(input)).receipt;
}

export async function runMachineTelemetry<T>(input: {
  root: string;
  directory: string;
  stateRoot: string;
  date: string;
  run: ServerRun;
  execution: MachineTelemetryExecution;
  /** The task name the opening fingerprint is filed under, when it is not the guarded task's: a runner opens as its job and times one operation of it. */
  opening_task_name?: string;
  /**
   * Told once, as soon as the opening fingerprint is written and verified, before the guarded task runs. A recording that fails
   * rejects the whole call and returns no file, so a caller that wants the opening kept in that case keeps it from here. It runs
   * outside the fingerprint's own guard and must not throw: one that does rejects the call as any other failure would.
   */
  onOpeningRecorded?: (opening: RecordedOpening) => void;
  /**
   * Given, this call captures no fingerprint: the runner's opening is an earlier call's, and its file is the caller's to
   * have in `stateRoot`, where the recorder verifies it. The reading links to the unit named here, or to none when the
   * runner has no opening.
   */
  linked_opening?: { hostUnitId: string | null };
  /** Given, this process is profiled while the task runs and the reading carries its CPU and memory. Linux only. */
  profile?: ProcessProfileScope;
  signal?: AbortSignal;
  executeTask: (signal: AbortSignal) => Promise<T>;
}): Promise<MachineTelemetryResult<T>> {
  const root = resolve(input.root);
  const stateRoot = resolve(input.stateRoot);
  const configRoot = join(root, "config");
  const machineServer = await loadHonoSettings(root, "machine");
  const opening: MachineTelemetryExecution = {
    ...input.execution, task_name: input.opening_task_name ?? input.execution.task_name,
  };

  let result: T | undefined;
  let taskError: { cause: unknown } | undefined;
  let hostUnitId: string | null = input.linked_opening?.hostUnitId ?? null;
  let fingerprintStatus: FingerprintCaptureStatus = input.linked_opening === undefined ? "disabled" : "linked";
  let profileStatus: ProcessProfileStatus = "disabled";
  const fingerprintFiles: PersistedLedgerFile[] = [];
  let performanceFiles: PersistedLedgerFile[] = [];

  // A measurement that fails says so and leaves the task's own outcome as it was.
  function reportFailure(event: string, error: unknown): void {
    console.error(JSON.stringify({
      event,
      run_id: input.execution.run_id,
      task_name: input.execution.task_name,
      reason: error instanceof Error ? error.message : "unknown_error",
    }));
  }

  await superviseMachineApiTask({
    root,
    startup: {
      group: "machine",
      nonce: randomUUID(),
      server: machineServer,
      directory: toCheckoutRelativePosix(root, input.directory),
      state_root: toCheckoutRelativePosix(root, stateRoot),
      registry_path: "config/ledgers.json",
      run: input.run,
      task_performance: {
        run_id: input.execution.run_id,
        attempt: input.execution.attempt,
        pipeline_name: input.execution.pipeline_name,
        shard: input.execution.shard,
        git_sha: input.execution.git_sha,
        ...(input.execution.job === null ? {} : { runner_job: input.execution.job }),
        accounting_days: [input.date],
      },
    },
    request: async (machineOrigin, machineSignal) => {
      const taskSignal = input.signal === undefined
        ? machineSignal
        : AbortSignal.any([machineSignal, input.signal]);

      let recordedOpening: RecordedOpening | undefined;
      if (input.linked_opening === undefined) {
        try {
          const response = await captureMachineFingerprint({
            configRoot, origin: machineOrigin, date: input.date, writer: fingerprintWriter(opening),
            pid: process.pid, signal: taskSignal,
          });
          if (response?.status === "written") {
            const receipt = response.files[0];
            if (receipt === undefined) throw new Error("Host fingerprint API reported written without a file receipt");
            const verified = await verifyHostFingerprintFile({
              stateRoot, configRoot, date: input.date, execution: opening, receipt,
            });
            hostUnitId = verified.unit_id;
            fingerprintFiles.push(receipt);
            fingerprintStatus = "recorded";
            recordedOpening = { file: receipt, hostUnitId: verified.unit_id };
          }
        } catch (error) {
          fingerprintStatus = "failed";
          reportFailure("machine_telemetry_host_fingerprint_failed", error);
        }
      }
      if (recordedOpening !== undefined) input.onOpeningRecorded?.(recordedOpening);

      let closeProfile: CloseTaskProfile | undefined;
      if (input.profile !== undefined && process.platform === "linux" && !taskSignal.aborted) {
        try {
          closeProfile = await openTaskProfile({
            origin: machineOrigin, pid: process.pid, context: input.run.context, signal: taskSignal,
            config: await loadProbeConfig(join(configRoot, "host-probes.json")),
            identity: {
              run_id: input.execution.run_id, pipeline_name: input.execution.pipeline_name,
              task_name: input.execution.task_name,
            },
          });
        } catch (error) {
          profileStatus = "failed";
          reportFailure("machine_telemetry_task_profile_failed", error);
        }
      }

      // Time only the guarded task, excluding listener startup, host fingerprinting and profile commands.
      const stopTimer = startTaskTimer();
      try {
        taskSignal.throwIfAborted();
        result = await input.executeTask(taskSignal);
      } catch (cause) {
        taskError = { cause };
      } finally {
        const elapsed = stopTimer();
        const outcome = input.signal?.aborted
          ? "cancelled"
          : taskError === undefined
            ? "success"
            : "error";
        let cells: ProfileCells | undefined;
        if (closeProfile !== undefined) {
          try {
            cells = await closeProfile(outcome, machineSignal);
            if (input.profile === "machine-only") cells = { ...cells, worker_rss_peak_kib: null, worker_cpu_time_ms: null };
            profileStatus = "recorded";
          } catch (error) {
            profileStatus = "failed";
            reportFailure("machine_telemetry_task_profile_failed", error);
          }
        }
        const recordSignal = AbortSignal.any([
          machineSignal,
          AbortSignal.timeout(machineServer.supervision.readiness_timeout_ms),
        ]);
        try {
          const response = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, machineOrigin), {
            method: "POST",
            headers: { "Content-Type": "application/json", ...writeTraceContext(input.run.context) },
            body: JSON.stringify({
              date: input.date,
              writer: {
                run_id: input.execution.run_id,
                attempt: input.execution.attempt,
                pipeline_name: input.execution.pipeline_name,
                task_name: input.execution.task_name,
                shard: input.execution.shard,
                git_sha: input.execution.git_sha,
              },
              measurement: {
                task_kind: "workflow-task",
                outcome,
                ...elapsed,
                ...cells,
                host_unit_id: hostUnitId,
              },
            }),
            redirect: "error",
            timeout: false,
            signal: recordSignal,
          } satisfies RequestInit & { timeout: false; signal: AbortSignal });
          if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
            await response.body?.cancel();
            throw new Error(`Task Performance API returned HTTP ${response.status}`);
          }
          const recorded = RecordTaskPerformanceResponseSchema.parse(await response.json());
          performanceFiles = [...recorded.files];
        } catch (error) {
          if (taskError !== undefined) {
            throw new AggregateError([taskError.cause, error], "Task execution and performance recording failed");
          }
          throw error;
        }
      }
    },
  });

  return {
    result,
    taskError,
    machineFiles: [...fingerprintFiles, ...performanceFiles],
    hostUnitId,
    fingerprintStatus,
    profileStatus,
  };
}
