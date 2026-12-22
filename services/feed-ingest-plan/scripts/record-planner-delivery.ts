/** Retain the planner's observed delivery result without granting another metadata write. */
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DELIVERY_API_PATHS, writeTraceContext } from "@idhazh/common-contracts";
import { commitPreparedBatch, PushRetrySchema } from "@idhazh/data-delivery";
import { withMachineRecording } from "@idhazh/host-probes/recording-task";
import { retainVerifiedLedgerFile, writeAtomically } from "@idhazh/ledger-file-writer";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import type { OwnedHttpTiming } from "@idhazh/serve-pipeline-apis/response";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema,
  verifyTaskPerformanceReceipt,
} from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { writeJsonLine } from "../src/logging/structured-logger";
import { readWorkflowDeliveryContext } from "./feed-ingest-plan-current-files";
import { resolvePublicationCommitter } from "./resolve-publication-committer";
import { plannerPipeline } from "./workflow-plan-task";

export const DELIVERY_TASK = DELIVERY_API_PATHS.persistData.slice(1);

export async function recordPlannerDelivery(input: Parameters<typeof readWorkflowDeliveryContext>[0] & {
  timing: OwnedHttpTiming;
  commit: string | null;
  signal?: AbortSignal;
}) {
  const { root, timing } = input;
  const warn = (step: string) => writeJsonLine({
    event: "planner_delivery_performance_unavailable", run_number: input.runNumber, attempt: input.attempt, step,
  });
  const evidence = join(input.directory, DELIVERY_TASK);
  const responsePath = join(evidence, "task-performance.json");
  const registryPath = join(root, "config", "ledgers.json");
  const retained = await (async () => {
    try {
      if (await Bun.file(responsePath).exists()) {
        warn("already-retained");
        return;
      }
      const { identity } = await readWorkflowDeliveryContext(input);
      const date = identity.run_id.slice(0, 10);
      const writer = {
        run_id: identity.run_id, attempt: identity.attempt, git_sha: identity.git_sha,
        pipeline_name: plannerPipeline(identity.job), shard: 0, task_name: DELIVERY_TASK,
      };
      const settings = await loadTaskPerformanceSettings(join(root, "config", "idhazh.json"));
      const request = RecordTaskPerformanceRequestSchema.parse({
        date, writer, measurement: {
          task_kind: "workflow-task", outcome: timing.outcome, elapsed_ms: timing.elapsed_ms,
          started_at: null, finished_at: null, host_unit_id: null,
        },
      });
      const prefix = `raw/task-performance/${date.replaceAll("-", "/")}`;
      const file = await withMachineRecording({
        root, env: { GITHUB_RUN_ID: input.runNumber },
        scope: {
          execution: {
            run_id: writer.run_id, attempt: writer.attempt, git_sha: writer.git_sha,
            pipeline_name: writer.pipeline_name, shard: writer.shard, runner_job: identity.job, accounting_days: [date],
          },
          memoryEnabled: settings.observability.memory_profiling_enabled,
        },
        async request(listener) {
          const reply = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, listener.origin), {
            method: "POST", redirect: "error", headers: {
              "content-type": "application/json", ...writeTraceContext(timing.operation),
            }, body: JSON.stringify(request),
            signal: AbortSignal.any([listener.signal, AbortSignal.timeout(listener.timeoutMs)]),
          });
          if (reply.status !== 200 || reply.headers.get("cache-control") !== "no-store") {
            await reply.body?.cancel();
            throw new Error("Machine recorder refused the delivery observation");
          }
          const response = RecordTaskPerformanceResponseSchema.parse(await readOwnedResponse(reply, listener.maxResponseBytes));
          await mkdir(evidence, { recursive: true });
          let saved;
          if (response.status === "written") {
            const { version: _version, ...row } = response.row;
            const [receipt] = response.files;
            if (!isDeepStrictEqual(row, {
              date, run_id: writer.run_id, pipeline_name: writer.pipeline_name, task_name: writer.task_name,
              shard: writer.shard, ...request.measurement,
            }) || receipt.path !== `${prefix}/${receipt.file_id}.parquet` || receipt.covers !== date || receipt.row_count !== 1) {
              throw new Error("Delivery observation differs from the verified request");
            }
            saved = await retainVerifiedLedgerFile({
              stateRoot: resolve(root, listener.stateRoot), outputRoot: evidence, receipt,
              verify: outputRoot => verifyTaskPerformanceReceipt({ outputRoot, registryPath, writer, row: response.row, receipt }),
            });
          }
          await writeAtomically(responsePath, Buffer.from(JSON.stringify(response)));
          return saved;
        },
      });
      return file === undefined ? undefined : { file, prefix };
    } catch {
      warn("record");
      return;
    }
  })();
  if (!retained || input.commit === null || timing.outcome !== "success" || input.signal?.aborted) return;
  try {
    const { file, prefix } = retained;
    const retry = PushRetrySchema.parse(await Bun.file(join(root, "config", "push-retry.json")).json());
    const remainingDeadlineSeconds = retry.deadline_seconds[input.job] ?? retry.deadline_seconds.default;
    if (remainingDeadlineSeconds === undefined) throw new Error("Delivery append deadline is absent");
    await commitPreparedBatch({
      repository: root, sourceRoot: evidence, committer: await resolvePublicationCommitter(root),
      message: "Record planner metadata delivery performance", remainingDeadlineSeconds,
      permittedPaths: [`state/${prefix}`],
      batch: {
        base_commit: input.commit,
        operations: [{
          kind: "add", path: `state/${file.source_path}`, source_path: file.source_path, sha256: file.file_sha256,
        }],
      },
    }, input.signal === undefined ? {} : { signal: input.signal });
  } catch {
    warn("append-only-delivery");
  }
}
