/** Time the planner request and record resource readings for its verified server process. */
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { closeTaskProfile, summarizeProfileCells } from "@idhazh/host-probes";
import type { ProbeConfig } from "@idhazh/host-probes/config";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { START_TASK_PROFILE_PATH } from "../../host-probes/src/api/server";
import { StartTaskProfileResponseSchema } from "../../host-probes/src/api/task-command-schema";
import { readProcessIdentity } from "../../host-probes/src/task-profile/process-stat";
import type { TaskOutcome } from "../../host-probes/src/task-profile/profile-schema";
import { PlanResponseSchema } from "../src/api/plan-response.schema";
import { writeJsonLine } from "../src/logging/structured-logger";
import type { ExecutionIdentity } from "./feed-ingest-plan-metadata";
import type { MeasurePlannerRequest } from "./feed-ingest-plan-http-client";
import { plannerTaskWriter, PLANNER_TASK_RECEIPT } from "./workflow-plan-task";

export function measurePlannerTask(input: {
  origin: string; directory: string; identity: ExecutionIdentity; config: ProbeConfig;
  context: OperationMetadata; hostUnitId: string | null; workflowSignal?: AbortSignal;
}): MeasurePlannerRequest {
  const { config, context } = input;
  const writer = plannerTaskWriter(input.identity);
  const identity = { run_id: writer.run_id, pipeline_name: writer.pipeline_name, task_name: writer.task_name };
  function warn(step: string) {
    writeJsonLine({ event: "planner_task_measurement_unavailable", run_id: writer.run_id, step });
  }
  async function post(path: string, body: object, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(config.task_profile.lifecycle_timeout_ms);
    const response = await fetch(new URL(path, input.origin), {
      method: "POST", headers: { "content-type": "application/json", ...writeTraceContext(context) },
      body: JSON.stringify(body), redirect: "error", timeout: false,
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    });
    if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
      await response.body?.cancel();
      throw new Error(`Machine command failed (${response.status})`);
    }
    return response.json();
  }
  return async (pid, signal, execute) => {
    const process = readProcessIdentity(pid, config.max_proc_bytes, {});
    const target = process.value === null ? null : { pid, start_ticks: process.value.start_ticks };
    let handle: string | undefined;
    if (target !== null) {
      try {
        const started = StartTaskProfileResponseSchema.parse(await post(START_TASK_PROFILE_PATH, { identity, target }, signal));
        if (started.status !== "started") throw new Error("Machine listener did not start a planner profile");
        handle = started.handle;
        if (!isDeepStrictEqual(started.target, target)) throw new Error("Planner profile targets another process");
      } catch {
        warn("start-profile");
      }
    } else warn("pin-planner");
    const finish = startTaskTimer();
    let timing: ReturnType<typeof finish> | undefined;
    let outcome: TaskOutcome = "error";
    try {
      signal.throwIfAborted();
      const reply = await execute();
      timing = finish();
      const parsed = PlanResponseSchema.safeParse(reply.body);
      if (reply.status === 200 && parsed.success && parsed.data.planning_complete && parsed.data.failure === null) {
        outcome = "success";
      }
      return reply;
    } finally {
      timing ??= finish();
      if (input.workflowSignal?.aborted) outcome = "cancelled";
      let resources: ReturnType<typeof summarizeProfileCells> | undefined;
      if (handle !== undefined) {
        try {
          const stopped = await closeTaskProfile(post, { handle, identity, target }, outcome);
          if (stopped === null) throw new Error("Planner profile did not close for the measured task and process");
          resources = summarizeProfileCells(stopped.profile);
        } catch { warn("stop-profile"); }
      }
      try {
        const result = RecordTaskPerformanceResponseSchema.parse(await post(RECORD_TASK_PERFORMANCE_PATH, {
          date: writer.run_id.slice(0, 10), writer, measurement: {
            task_kind: "workflow-task", outcome, ...timing, ...resources, host_unit_id: input.hostUnitId,
          },
        }));
        await writeAtomically(join(input.directory, PLANNER_TASK_RECEIPT), Buffer.from(JSON.stringify(result), "utf8"));
      } catch { warn("record-performance"); }
    }
  };
}
