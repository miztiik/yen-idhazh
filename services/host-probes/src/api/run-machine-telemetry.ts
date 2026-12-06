/** Capture a pinned host fingerprint and record terminal workflow-task performance over machine:8788. */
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

export type FingerprintCaptureStatus = "recorded" | "disabled" | "failed";

export type MachineTelemetryResult<T> = {
  result: T | undefined;
  taskError: { cause: unknown } | undefined;
  machineFiles: PersistedLedgerFile[];
  hostUnitId: string | null;
  fingerprintStatus: FingerprintCaptureStatus;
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

async function loadHostFingerprintRegistration(configRoot: string): Promise<LedgerRegistration> {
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

export async function verifyHostFingerprintFile(input: {
  stateRoot: string;
  configRoot: string;
  date: string;
  execution: MachineTelemetryExecution;
  receipt: PersistedLedgerFile;
}): Promise<PersistedLedgerFile & { unit_id: string }> {
  const receipt = PersistedLedgerFileSchema.required({ unit_id: true }).parse(input.receipt);
  const registration = await loadHostFingerprintRegistration(input.configRoot);
  if (receipt.covers !== input.date) {
    throw new Error("Host fingerprint receipt covers a different UTC day");
  }
  const writer: WriterIdentity = {
    run_id: input.execution.run_id,
    attempt: input.execution.attempt,
    job: input.execution.job,
    pipeline_name: input.execution.pipeline_name,
    task_name: input.execution.task_name,
    shard: input.execution.shard,
    producer: HOST_FINGERPRINT_PRODUCER,
    git_sha: input.execution.git_sha,
  };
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
    return receipt;
  }
  throw new Error(`Host fingerprint receipt was not found under ${input.stateRoot}: ${receipt.path}`);
}

export async function runMachineTelemetry<T>(input: {
  root: string;
  directory: string;
  stateRoot: string;
  date: string;
  run: ServerRun;
  execution: MachineTelemetryExecution;
  signal?: AbortSignal;
  executeTask: (signal: AbortSignal) => Promise<T>;
}): Promise<MachineTelemetryResult<T>> {
  const root = resolve(input.root);
  const stateRoot = resolve(input.stateRoot);
  const configRoot = join(root, "config");
  const settingsPath = join(configRoot, "idhazh.json");
  const [machineServer, fingerprintConfig, fingerprintSettings] = await Promise.all([
    loadHonoSettings(root, "machine"),
    loadFingerprintConfig(join(configRoot, "host-fingerprints.json")),
    loadFingerprintSettings(settingsPath),
  ]);

  let result: T | undefined;
  let taskError: { cause: unknown } | undefined;
  let hostUnitId: string | null = null;
  let fingerprintStatus: FingerprintCaptureStatus = "disabled";
  const fingerprintFiles: PersistedLedgerFile[] = [];
  let performanceFiles: PersistedLedgerFile[] = [];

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

      if (!fingerprintSettings.observability.host_fingerprint) {
        fingerprintStatus = "disabled";
      } else {
        try {
          const target = await pinFingerprintTarget(process.pid, fingerprintConfig);
          const response = await requestFingerprint(
            machineOrigin,
            {
              date: input.date,
              writer: {
                run_id: input.execution.run_id,
                attempt: input.execution.attempt,
                job: input.execution.job,
                pipeline_name: input.execution.pipeline_name,
                task_name: input.execution.task_name,
                shard: input.execution.shard,
                producer: HOST_FINGERPRINT_PRODUCER,
                git_sha: input.execution.git_sha,
              },
              target,
            },
            fingerprintConfig,
            fingerprintSettings,
            taskSignal,
          );
          if (response.status === "written") {
            const receipt = response.files[0];
            if (receipt === undefined) {
              throw new Error("Host fingerprint API reported written without a file receipt");
            }
            const verified = await verifyHostFingerprintFile({
              stateRoot,
              configRoot,
              date: input.date,
              execution: input.execution,
              receipt,
            });
            hostUnitId = verified.unit_id;
            fingerprintFiles.push(receipt);
            fingerprintStatus = "recorded";
          } else {
            fingerprintStatus = "disabled";
          }
        } catch (error) {
          fingerprintStatus = "failed";
          console.error(JSON.stringify({
            event: "machine_telemetry_host_fingerprint_failed",
            run_id: input.execution.run_id,
            task_name: input.execution.task_name,
            reason: error instanceof Error ? error.message : "unknown_error",
          }));
        }
      }

      // Time only the guarded task, excluding listener startup and host fingerprinting.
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
  };
}
