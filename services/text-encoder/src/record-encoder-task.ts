/** File one terminal encoder measurement through the existing machine listener. */
import { randomUUID } from "node:crypto";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CurrentTaskPerformanceRowSchema, writeTraceContext } from "@idhazh/common-contracts";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { loadConfig as loadProbeConfig } from "@idhazh/host-probes/config";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";
import { summarizeClosedTaskProfile } from "@idhazh/host-probes";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { API_HEALTH_PATH, ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema,
  verifyTaskPerformanceReceipt,
} from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings, TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import type { startTaskTimer } from "@idhazh/task-performance/timer";
import { z } from "zod";
import { emitEncoderEvent } from "./create-encoder-event";
import { ENCODER_VERSION } from "./declare-encoder-contracts";
import type { EncoderWork } from "./declare-encoder-contracts";
import { checkoutPath } from "./load-encoder-config";

export const ENCODER_RECEIPT = "encode-texts-task-performance.json";
export type TaskOutcome = "success" | "error" | "cancelled";
type Timing = ReturnType<ReturnType<typeof startTaskTimer>>;
type ResourceCells = Omit<ReturnType<typeof summarizeClosedTaskProfile>, keyof Timing | "outcome">;
export type EncoderRecorder = {
  profile: (pid: number, signal: AbortSignal) => Promise<(outcome: TaskOutcome) => Promise<void>>;
  record: (outcome: TaskOutcome, timing: Timing, work: EncoderWork | undefined) => Promise<void>;
};

const RecordingLaunchSchema = z.strictObject({
  execution: TaskPerformanceExecutionSchema.refine(execution => execution.accounting_days.length === 1,
    "One encoder task charges one accounting day"),
  state_root: z.string().min(1),
  registry_path: z.string().min(1).optional(),
});

export async function readEncoderRecording(root: string, path: string) {
  const launch = RecordingLaunchSchema.parse(await Bun.file(join(root, checkoutPath(root, path))).json());
  const state_root = checkoutPath(root, launch.state_root);
  const registry_path = checkoutPath(root, launch.registry_path ?? "config/ledgers.json");
  if (!state_root.startsWith("backend/var/") || !registry_path.startsWith("config/")) {
    throw new Error("Task Performance requires a private run output and committed registry");
  }
  return { execution: launch.execution, state_root, registry_path };
}
export type EncoderRecording = Awaited<ReturnType<typeof readEncoderRecording>>;

export async function withEncoderRecording<T>(input: {
  root: string; directory: string; run: ServerRun; launch: EncoderRecording;
  execute: (recorder: EncoderRecorder) => Promise<T>;
}): Promise<T> {
  const { root, directory, run, launch, execute } = input;
  const [server, probes, settings] = await Promise.all([
    loadHonoSettings(root, "machine"), loadProbeConfig(join(root, "config", "host-probes.json")),
    loadTaskPerformanceSettings(join(root, "config", "idhazh.json")),
  ]);
  const { run_id, attempt, pipeline_name, shard, git_sha, accounting_days: [date] } = launch.execution;
  const writer = { run_id, attempt, pipeline_name, shard, git_sha, task_name: "encode-texts" };
  const identity = { run_id, pipeline_name, task_name: writer.task_name };
  const warn = () => emitEncoderEvent("text-encoder.lifecycle",
    { version: ENCODER_VERSION, phase: "failed", code: "PERFORMANCE_FAILED" }, run.context);
  const deadline = probes.task_profile.lifecycle_timeout_ms;
  const bound = probes.max_request_body_bytes * (probes.task_profile.max_retained_samples + 1);
  async function invoke(origin: string) {
    let resources: ResourceCells | undefined;
    async function post(path: string, body: unknown, signal?: AbortSignal) {
      const timeout = AbortSignal.timeout(deadline);
      const response = await fetch(new URL(path, origin), {
        method: "POST", body: JSON.stringify(body), redirect: "error",
        headers: { "Content-Type": "application/json", ...writeTraceContext(run.context) },
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
      if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
        await response.body?.cancel();
        throw new Error("Machine recording command refused the encoder task");
      }
      return readOwnedResponse(response, bound);
    }
    return execute({
      async profile(pid, signal) {
        if (process.platform !== "linux") return async () => {};
        try {
          const process = readProcessIdentity(pid, probes.max_proc_bytes, {});
          if (process.value === null) throw new Error("Encoder process identity unavailable");
          const target = { pid, start_ticks: process.value.start_ticks };
          const started = StartTaskProfileResponseSchema.parse(await post(START_TASK_PROFILE_PATH,
            { identity, target }, signal));
          if (started.status === "disabled") return async () => {};
          if (!isDeepStrictEqual(started.target, target)) throw new Error("Profile does not target the encoder");
          return async outcome => {
            try {
              const reply = StopTaskProfileResponseSchema.parse(await post(STOP_TASK_PROFILE_PATH,
                { handle: started.handle, outcome }));
              if (reply.status !== "stopped" || reply.handle !== started.handle || reply.end_reason !== "explicit_stop"
                || !isDeepStrictEqual(reply.profile.identity, identity) || reply.profile.outcome !== outcome
                || reply.profile.processes.worker.closing.pid !== pid
                || reply.profile.processes.worker.closing.start_ticks !== target.start_ticks) {
                throw new Error("Closed profile differs from the owned encoder process");
              }
              const { elapsed_ms: _elapsed, started_at: _start, finished_at: _end, outcome: _outcome, ...cells }
                = summarizeClosedTaskProfile(reply.profile);
              resources = cells;
            } catch { warn(); }
          };
        } catch {
          warn();
          return async () => {};
        }
      },
      async record(outcome, timing, work) {
        const request = RecordTaskPerformanceRequestSchema.parse({
          date, writer, measurement: { task_kind: "workflow-task", outcome, ...timing, ...resources,
            tokens_in: work?.tokens_in, model_calls: work?.forwards, model_seconds: work?.model_seconds },
        });
        const receipt = RecordTaskPerformanceResponseSchema.parse(await post(RECORD_TASK_PERFORMANCE_PATH, request));
        if (receipt.status === "written" && (receipt.row.run_id !== run_id || receipt.row.date !== date
          || receipt.row.pipeline_name !== pipeline_name || receipt.row.task_name !== writer.task_name
          || receipt.row.shard !== shard || receipt.row.outcome !== outcome
          || receipt.row.elapsed_ms !== timing.elapsed_ms || receipt.row.tokens_in !== (work?.tokens_in ?? null)
          || receipt.row.model_calls !== (work?.forwards ?? null) || receipt.row.model_seconds !== (work?.model_seconds ?? null)
          || receipt.files[0].covers !== date || receipt.files[0].row_count !== 1)) {
          throw new Error("Task Performance receipt differs from the submitted encoding work");
        }
        if (receipt.status === "written") await verifyTaskPerformanceReceipt({
          outputRoot: join(root, launch.state_root), registryPath: join(root, launch.registry_path), writer,
          row: CurrentTaskPerformanceRowSchema.parse(receipt.row), receipt: receipt.files[0],
        });
        const path = join(root, directory, ENCODER_RECEIPT);
        await writeFile(`${path}.tmp`, JSON.stringify(receipt), { flag: "wx" });
        await rename(`${path}.tmp`, path);
      },
    });
  }
  const inherited = process.env.IDHAZH_MACHINE_API_ORIGIN;
  if (inherited !== undefined) {
    if (inherited !== apiOrigin(server) || process.env.IDHAZH_MACHINE_API_STATE_ROOT === undefined
      || checkoutPath(root, process.env.IDHAZH_MACHINE_API_STATE_ROOT) !== launch.state_root) {
      throw new Error("Inherited machine recorder does not match the trusted recording context");
    }
    const response = await fetch(new URL(API_HEALTH_PATH, inherited), {
      redirect: "error", signal: AbortSignal.timeout(deadline),
    });
    const { identity: ready } = z.strictObject({ identity: ApiReadySchema }).parse(await readOwnedResponse(response, bound));
    if (response.status !== 200 || response.headers.get("cache-control") !== "no-store"
      || ready.group !== "machine" || ready.port !== server.port || !ready.enabled) {
      throw new Error("Inherited machine listener identity differs");
    }
    return invoke(inherited);
  }
  return superviseMachineApiTask({
    root, startup: {
      group: "machine", nonce: randomUUID(), server, directory, run,
      state_root: launch.state_root, registry_path: launch.registry_path, task_performance: launch.execution,
      task_profile_memory_enabled: settings.observability.memory_profiling_enabled,
    },
    request: invoke,
  });
}
