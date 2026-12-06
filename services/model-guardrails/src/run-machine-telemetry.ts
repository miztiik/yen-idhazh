/** Capture a pinned host fingerprint and record terminal workflow-task performance over machine:8788. */
import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, resolve } from "node:path";
import { HOST_FINGERPRINT_PRODUCER, writeTraceContext } from "@idhazh/common-contracts";
import { pinFingerprintTarget, requestFingerprint } from "@idhazh/host-fingerprints/client";
import {
  loadConfig as loadFingerprintConfig,
  loadSettings as loadFingerprintSettings,
} from "@idhazh/host-fingerprints/config";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import {
  RECORD_TASK_PERFORMANCE_PATH,
  RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { verifyHostFingerprintFile } from "./verify-guardrails-outputs";
import type { GuardrailsExecutionIdentity } from "./verify-guardrails-outputs";

export type FingerprintCaptureStatus = "recorded" | "disabled" | "failed";

export type MachineTelemetryResult<T> = {
  result: T | undefined;
  taskError: { cause: unknown } | undefined;
  machineFiles: PersistedLedgerFile[];
  hostUnitId: string | null;
  fingerprintStatus: FingerprintCaptureStatus;
};

function toCheckoutRelativePosix(root: string, target: string): string {
  const resolved = isAbsolute(target) ? resolve(target) : resolve(root, target);
  const rel = relative(resolve(root), resolved).replaceAll("\\", "/");
  return PrivatePathSchema.parse(rel === "" ? "." : rel);
}

export async function runMachineTelemetry<T>(input: {
  root: string;
  directory: string;
  stateRoot: string;
  date: string;
  run: ServerRun;
  execution: GuardrailsExecutionIdentity;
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
            event: "model_guardrails_host_fingerprint_failed",
            run_id: input.execution.run_id,
            task_name: input.execution.task_name,
            reason: error instanceof Error ? error.message : "unknown_error",
          }));
        }
      }

      // Time only the guarded API work, excluding listener startup and host fingerprinting.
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
            throw new AggregateError([taskError.cause, error], "Guardrails task and performance recording failed");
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
