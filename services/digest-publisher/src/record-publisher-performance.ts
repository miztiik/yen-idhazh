/** Run one Publisher command independently of recording, retaining verified evidence when work closes. */
import { join, resolve } from "node:path";
import { HOST_FINGERPRINT_PRODUCER, writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { VerifiedDeliveryBatch } from "@idhazh/data-delivery";
import { loadConfig as loadProbeConfig } from "@idhazh/host-probes/config";
import { captureMachineFingerprint, verifyHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import type { MachineTelemetryExecution } from "@idhazh/host-probes/machine-telemetry";
import { withMachineRecording } from "@idhazh/host-probes/recording-task";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import type { SupervisionSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings, TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import { collectPublisherPerformance } from "./collect-publisher-performance";
import type { PublisherPerformance } from "./collect-publisher-performance";
import { retainPerformanceReceipt, retainTaskPerformance } from "./retain-publisher-performance";
import { appendPublisherPerformance } from "./append-publisher-performance";

export type { PublisherPerformance } from "./collect-publisher-performance";
export type PublisherPerformanceFiles = {
  evidenceRoot: string; date: string; files: VerifiedDeliveryBatch["files"];
};

async function readPublisherPerformanceLimits(root: string) {
  const [machine, probes, delivery] = await Promise.all([
    loadHonoSettings(root, "machine"),
    loadProbeConfig(join(root, "config", "host-probes.json")),
    loadHonoSettings(root, "delivery"),
  ]);
  const recordingMs = Math.max(machine.supervision.readiness_timeout_ms, probes.task_profile.lifecycle_timeout_ms);
  // Forced exit and diagnostic drain each get the supervisor's forced-exit allowance.
  const cleanupMs = (settings: SupervisionSettings) => settings.shutdown_timeout_ms + 2 * settings.forced_exit_timeout_ms;
  return {
    recordingMs,
    tailMs: Math.max(recordingMs + cleanupMs(machine.supervision), cleanupMs(delivery.supervision)),
  };
}

export async function readPublisherPerformanceTailMs(root: string): Promise<number> {
  return (await readPublisherPerformanceLimits(root)).tailMs;
}

export async function withPublisherPerformance<T>(input: {
  root: string;
  directory: string;
  run: ServerRun;
  revision: string;
  job: string;
  signal: AbortSignal;
  allowWrites: boolean | (() => boolean);
  captureOpening?: false;
  onRetained?: (evidence: PublisherPerformanceFiles) => void;
}, execute: (performance: PublisherPerformance) => Promise<T>): Promise<T> {
  const { root, directory, run, signal } = input;
  const performance = collectPublisherPerformance(signal);
  let work: Promise<T> | undefined;
  const runWork = () => work ??= Promise.resolve().then(() => execute(performance));
  const warn = (step: string) => writeEventLine({
    event: "publisher_task_performance_unavailable", run_id: run.run_id, step,
  });
  if (signal.aborted) return runWork();

  const date = run.started_at.slice(0, 10);
  const configRoot = join(root, "config");
  const registryPath = join(configRoot, "ledgers.json");
  const evidenceRoot = resolve(root, directory, "task-performance");
  const files: VerifiedDeliveryBatch["files"] = [];
  try {
    const scope = TaskPerformanceExecutionSchema.parse({
      run_id: `${date}-${run.run_id}`, attempt: run.attempt, pipeline_name: "digest",
      shard: 0, git_sha: input.revision, runner_job: input.job, accounting_days: [date],
    });
    const [settings, { recordingMs }] = await Promise.all([
      loadTaskPerformanceSettings(join(configRoot, "idhazh.json")),
      readPublisherPerformanceLimits(root),
    ]);
    const writer = {
      run_id: scope.run_id, attempt: scope.attempt, pipeline_name: scope.pipeline_name,
      shard: scope.shard, git_sha: scope.git_sha,
    };
    await withMachineRecording({
      root,
      env: { GITHUB_RUN_ID: run.run_id },
      scope: { execution: scope, memoryEnabled: settings.observability.memory_profiling_enabled },
      async request(listener) {
        const sourceRoot = resolve(root, listener.stateRoot);
        let hostUnitId: string | null = null;
        const execution: MachineTelemetryExecution = { ...writer, task_name: "assemble", job: input.job };
        if (input.captureOpening !== false) try {
          const fingerprint = await captureMachineFingerprint({
            configRoot, origin: listener.origin, date, writer: { ...execution, producer: HOST_FINGERPRINT_PRODUCER },
            pid: process.pid, signal: AbortSignal.any([listener.signal, signal]),
          });
          if (fingerprint?.status === "written") {
            const completed = fingerprint.files[0];
            if (completed === undefined) throw new Error("Opening fingerprint did not name its completed file");
            const receipt = await verifyHostFingerprintFile({
              stateRoot: sourceRoot, configRoot, date, execution, receipt: completed,
            });
            files.push(await retainPerformanceReceipt({
              sourceRoot, evidenceRoot, family: "host-fingerprint", date, receipt,
              verify: stateRoot => verifyHostFingerprintFile({ stateRoot, configRoot, date, execution, receipt }),
            }));
            hostUnitId = receipt.unit_id;
            await writeAtomically(join(evidenceRoot, "host-fingerprint.json"), Buffer.from(JSON.stringify(fingerprint)));
          }
        } catch {
          warn("opening-fingerprint");
        }

        // The original result (or exception) is returned after terminal receipts have been retained.
        await Promise.allSettled([runWork()]);
        const terminalSignal = AbortSignal.any([listener.signal, AbortSignal.timeout(recordingMs)]);
        for (const [task, timing] of performance.measurements()) {
          if (terminalSignal.aborted) {
            warn("recording-deadline");
            break;
          }
          try {
            const request = RecordTaskPerformanceRequestSchema.parse({
              date,
              writer: { ...writer, task_name: task },
              measurement: { ...timing, task_kind: "workflow-task", host_unit_id: hostUnitId },
            });
            const reply = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, listener.origin), {
              method: "POST",
              headers: { "Content-Type": "application/json", ...writeTraceContext(run.context) },
              body: JSON.stringify(request),
              redirect: "error",
              signal: terminalSignal,
            });
            if (reply.status !== 200 || reply.headers.get("cache-control") !== "no-store") {
              await reply.body?.cancel();
              throw new Error("Machine recorder refused the Publisher observation");
            }
            const response = RecordTaskPerformanceResponseSchema.parse(
              await readOwnedResponse(reply, listener.maxResponseBytes),
            );
            const file = await retainTaskPerformance({ sourceRoot, evidenceRoot, registryPath, request, response });
            if (file !== null) files.push(file);
          } catch {
            warn(task);
          }
        }
      },
    });
  } catch {
    warn("machine-listener");
  }

  try {
    if (input.onRetained !== undefined) input.onRetained({ evidenceRoot, date, files });
    else await appendPublisherPerformance({ ...input, evidenceRoot, date, files,
      allowWrites: typeof input.allowWrites === "function" ? input.allowWrites() : input.allowWrites });
  } catch {
    warn("append-only-delivery");
  }
  return runWork();
}
