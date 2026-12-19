/** Submit and verify terminal digest task measurements on the owned machine API. */
import { isDeepStrictEqual } from "node:util";
import { OperationMetadataSchema, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { readVerifiedHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import type { MachineTelemetryExecution } from "@idhazh/host-probes/machine-telemetry";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema,
  verifyTaskPerformanceReceipt,
} from "@idhazh/task-performance/api";
import { TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import type { TaskPerformanceExecution } from "@idhazh/task-performance/config";
import { z } from "zod";

type Measurement = z.input<typeof RecordTaskPerformanceRequestSchema>["measurement"];
export type DigestMachine = {
  origin: string;
  stateRoot: string;
  registryPath: string;
  timeoutMs: number;
  maxResponseBytes: number;
  context: OperationMetadata;
  execution: TaskPerformanceExecution;
  date: string;
  opening?: { receipt: PersistedLedgerFile; execution: MachineTelemetryExecution; configRoot: string };
  dispatch?: (request: Request) => Promise<Response>;
};

export async function createDigestMachine(input: DigestMachine) {
  const execution = TaskPerformanceExecutionSchema.parse(input.execution);
  const context = OperationMetadataSchema.parse(input.context);
  if (execution.pipeline_name !== "digest" || !execution.accounting_days.includes(input.date)) {
    throw new Error("Machine recording execution does not admit this digest day");
  }
  const origin = new URL(input.origin);
  if (origin.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(origin.hostname)
    || !origin.port || origin.username || origin.password || origin.pathname !== "/"
    || origin.search || origin.hash) throw new Error("Machine recording requires an owned loopback listener");
  if (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0
    || !Number.isSafeInteger(input.maxResponseBytes) || input.maxResponseBytes <= 0) {
    throw new Error("Machine recording requires bounded requests");
  }
  const { run_id, attempt, pipeline_name, shard, git_sha } = execution;
  let hostUnitId: string | null = null;
  let cpuModel: string | null = null;
  if (input.opening !== undefined) {
    const opening = input.opening;
    const owned = opening.execution;
    if (owned.run_id !== run_id || owned.attempt !== attempt || owned.pipeline_name !== pipeline_name
      || owned.shard !== shard || owned.git_sha !== git_sha || owned.job !== (execution.runner_job ?? null)) {
      throw new Error("Opening fingerprint belongs to a different digest execution");
    }
    const openingHost = await readVerifiedHostFingerprintFile({
      stateRoot: input.stateRoot, configRoot: opening.configRoot, date: input.date,
      execution: owned, receipt: opening.receipt,
    });
    hostUnitId = openingHost.receipt.unit_id;
    cpuModel = openingHost.row.cpu_model;
  }
  const identity = { run_id, pipeline_name, task_name: "work" };
  async function post(path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(input.timeoutMs);
    const request = new Request(new URL(path, origin), {
      method: "POST", redirect: "error", headers: {
        "content-type": "application/json", ...writeTraceContext(context),
      },
      body: JSON.stringify(body), signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    });
    const response = await (input.dispatch === undefined ? fetch(request) : input.dispatch(request));
    if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
      await response.body?.cancel();
      throw new Error(`Machine command failed with HTTP ${response.status}`);
    }
    return readOwnedResponse(response, input.maxResponseBytes);
  }
  async function record(task_name: string, measurement: Measurement) {
    if (measurement.host_unit_id != null && measurement.host_unit_id !== hostUnitId) {
      throw new Error("Task measurement does not use this execution's verified opening fingerprint");
    }
    const request = RecordTaskPerformanceRequestSchema.parse({
      date: input.date, writer: { run_id, attempt, pipeline_name, task_name, shard, git_sha },
      measurement: { ...measurement, host_unit_id: hostUnitId },
    });
    const result = RecordTaskPerformanceResponseSchema.parse(await post(RECORD_TASK_PERFORMANCE_PATH, request));
    if (result.status === "written") {
      const { version: _version, date, run_id: rowRun, pipeline_name: pipeline,
        task_name: task, shard: rowShard, ...cells } = result.row;
      if (date !== input.date || rowRun !== run_id || pipeline !== pipeline_name || task !== task_name
        || rowShard !== shard || !isDeepStrictEqual(cells, request.measurement)
        || result.files[0].covers !== input.date || result.files[0].row_count !== 1) {
        throw new Error("Machine receipt differs from the submitted task");
      }
      await verifyTaskPerformanceReceipt({
        outputRoot: input.stateRoot, registryPath: input.registryPath,
        writer: request.writer, row: result.row, receipt: result.files[0],
      });
    }
    return result;
  }
  return {
    identity, context, execution, cpuModel, date: input.date, stateRoot: input.stateRoot,
    registryPath: input.registryPath, post, record,
  };
}
