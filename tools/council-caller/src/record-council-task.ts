/** File one Council task against its original, verified runner fingerprint. */
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { JudgeCostsSchema, JudgeWorkRatesSchema, ReadTaskPerformanceRowSchema, TaskPerformanceRawContracts } from "@idhazh/common-contracts";
import type { PreparedCosts, StoredTaskPerformanceRow, WriterIdentity } from "@idhazh/common-contracts";
import { summarizeClosedTaskProfile } from "@idhazh/host-probes";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { loadConfig } from "@idhazh/host-probes/config";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { readOwnedResponse } from "./read-owned-response";
import {
  COUNCIL_MACHINE_PIPELINE, loadMachineRegistry, placeMachineBytes, readCouncilOpening, readMachineFile, retainCouncilMachineFile,
} from "./retain-council-machine-evidence";

const MachineSettings = z.strictObject({
  stateRoot: z.string().regex(/^backend\/var\/machine-task-[A-Za-z0-9_-]+\/state$/),
  timeoutMs: z.int().positive(),
  maxBytes: z.int().positive(),
});

type Measurement = z.input<typeof RecordTaskPerformanceRequestSchema>["measurement"];
export type CouncilTaskReading = Omit<Measurement, "host_unit_id" | "task_kind" | "subject_id">;
export type CouncilTaskProgress = {
  outcome?: Measurement["outcome"];
  costs?: PreparedCosts;
  completedCount?: number;
};
type CouncilTaskRecording = {
  root: string;
  env: NodeJS.ProcessEnv;
  date: string;
  writer: WriterIdentity;
  store: string;
  opening: { date: string; writer: WriterIdentity; store: string };
  kind: Measurement["task_kind"];
  subject: string | null;
  warn: (reason: string) => void;
  send?: (request: Request) => Promise<Response> | Response;
};

export async function openCouncilTaskRecorder(input: CouncilTaskRecording) {
  const { root, env, opening, writer, date, store, kind, subject, warn } = input;
  const origin = env.IDHAZH_MACHINE_API_ORIGIN;
  if (origin === undefined) return undefined;

  async function prepare() {
    try {
      const settings = await loadHonoSettings(root, "machine");
      if (origin !== apiOrigin(settings)) throw new Error("Machine origin does not match the committed listener");
      const limits = MachineSettings.parse({
        stateRoot: env.IDHAZH_MACHINE_API_STATE_ROOT,
        timeoutMs: Number(env.IDHAZH_MACHINE_API_TIMEOUT_MS),
        maxBytes: Number(env.IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES),
      });
      return { limits, registry: await loadMachineRegistry(root) };
    } catch {
      warn("Inherited machine listener is unavailable; work is not retried");
      return undefined;
    }
  }

  const machine = await prepare();
  if (machine === undefined) return undefined;
  const { limits, registry } = machine;

  let hostUnitId: string | null = null;
  try {
    const found = await readCouncilOpening({ root, registry, ...opening });
    if (found !== undefined) {
      await placeMachineBytes(root, `${limits.stateRoot}/${found.receipt.path}`, found.bytes);
      hostUnitId = found.envelope.unit_id;
    }
  } catch {
    warn("Opening fingerprint could not be verified; work continues without a task receipt");
    return undefined;
  }

  async function post(path: string, value: object, cancellation?: AbortSignal) {
    const timeout = AbortSignal.timeout(limits.timeoutMs);
    const request = new Request(new URL(path, origin), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
      redirect: "error",
      signal: cancellation === undefined ? timeout : AbortSignal.any([timeout, cancellation]),
    });
    const reply = await (input.send === undefined ? fetch(request, { timeout: false }) : input.send(request));
    if (reply.status !== 200 || reply.headers.get("cache-control") !== "no-store") {
      await reply.body?.cancel();
      throw new Error("Inherited machine listener refused a command");
    }
    return readOwnedResponse(reply, limits.maxBytes);
  }

  async function record(reading: CouncilTaskReading, signal?: AbortSignal) {
    const { job: _job, producer: _producer, ...requestWriter } = writer;
    const ledger = "task-performance";
    const response = RecordTaskPerformanceResponseSchema.parse(await post(RECORD_TASK_PERFORMANCE_PATH, {
      date, writer: requestWriter,
      measurement: { ...reading, host_unit_id: hostUnitId, task_kind: kind, subject_id: subject },
    }, signal));
    if (response.status !== "written") return;
    const [expected] = response.files;
    const file = await readMachineFile<StoredTaskPerformanceRow>({
      root, registry, state: limits.stateRoot, path: expected.path, date, writer, ledger,
      contract: TaskPerformanceRawContracts,
    });
    if (!isDeepStrictEqual(file.receipt, expected) || file.row.host_unit_id !== hostUnitId
      || file.row.task_kind !== kind || file.row.subject_id !== subject || file.row.outcome !== reading.outcome
      || !isDeepStrictEqual(ReadTaskPerformanceRowSchema.parse(file.row), response.row)) {
      throw new Error("Council task measurement does not match its receipt and host");
    }
    await retainCouncilMachineFile({ root, store, date, writer, file, ledger });
  }

  return { post, record };
}

export async function measureProfiledCouncilTask<Result>(input: CouncilTaskRecording & {
  pid: number; signal: AbortSignal; readyWork?: true;
  execute: (progress: CouncilTaskProgress) => Promise<Result>;
}): Promise<Result> {
  const { root, writer, pid, signal, execute, warn, readyWork } = input;
  const progress: CouncilTaskProgress = {};
  const machine = await openCouncilTaskRecorder(input);
  if (machine === undefined) return execute(progress);
  const { post, record } = machine;
  const identity = { run_id: writer.run_id, pipeline_name: COUNCIL_MACHINE_PIPELINE, task_name: writer.task_name };

  async function openProfile() {
    try {
      const config = await loadConfig(join(root, "config", "host-probes.json"));
      const process = readProcessIdentity(pid, config.max_proc_bytes, {});
      if (process.value === null) throw new Error("Task PID and start ticks are unavailable");
      const target = { pid, start_ticks: process.value.start_ticks };
      const started = StartTaskProfileResponseSchema.parse(await post(START_TASK_PROFILE_PATH, { identity, target }, signal));
      if (started.status !== "started") return undefined;
      if (!isDeepStrictEqual(started.target, target)) throw new Error("Profile did not pin the task process");
      return started;
    } catch {
      warn("Could not profile the owned task process");
      return undefined;
    }
  }

  const profile = await openProfile();
  async function closeProfile(outcome: NonNullable<CouncilTaskProgress["outcome"]>) {
    if (profile === undefined) return undefined;
    try {
      const stopped = StopTaskProfileResponseSchema.parse(await post(STOP_TASK_PROFILE_PATH, { handle: profile.handle, outcome }));
      if (stopped.status !== "stopped" || stopped.handle !== profile.handle || stopped.end_reason !== "explicit_stop"
        || stopped.profile.end_reason !== "explicit_stop" || stopped.profile.outcome !== outcome
        || !isDeepStrictEqual(stopped.profile.identity, identity)
        || stopped.profile.traceId !== profile.traceId || stopped.profile.spanId !== profile.spanId
        || stopped.profile.processes.worker.closing.pid !== pid
        || stopped.profile.processes.worker.closing.start_ticks !== profile.target.start_ticks) {
        throw new Error("Closed profile differs from the owned worker or work outcome");
      }
      return summarizeClosedTaskProfile(stopped.profile);
    } catch {
      warn("Could not close the owned task profile");
      return undefined;
    }
  }

  const finish = startTaskTimer();
  try {
    if (readyWork) return await execute(progress);
    signal.throwIfAborted();
    progress.outcome = "error";
    const result = await execute(progress);
    progress.outcome = "success";
    return result;
  } finally {
    const timing = finish();
    const { costs, completedCount } = progress;
    const outcome = !readyWork && progress.outcome !== undefined && signal.aborted
      ? "cancelled" : progress.outcome;
    const sampled = await closeProfile(outcome ?? (signal.aborted ? "cancelled" : "error"));
    if (outcome !== undefined && (sampled !== undefined || readyWork)) {
      try {
        await record({
          ...(readyWork ? sampled ?? timing : { ...sampled, ...timing }),
          ...(readyWork ? { work_window: "ready-work", completed_count: completedCount ?? null } : {}),
          ...measuredModelCosts(costs), outcome,
        });
      } catch { warn("Could not retain a verified task measurement; work was not retried"); }
    }
  }
}

function measuredModelCosts(facts: PreparedCosts | undefined) {
  if (facts === undefined) return {};
  const costs = JudgeCostsSchema.parse({
    model_calls: facts.model_calls, tokens_in: facts.tokens_in, tokens_out: facts.tokens_out,
    model_seconds: facts.model_seconds,
  });
  const rates = facts.drawn_pairs_per_minute === undefined ? {} : JudgeWorkRatesSchema.parse({
    drawn_pairs_per_minute: facts.drawn_pairs_per_minute,
    cgroup_nr_throttled: facts.cgroup_nr_throttled,
    cgroup_throttled_usec: facts.cgroup_throttled_usec,
  });
  return { ...costs, ...rates };
}
