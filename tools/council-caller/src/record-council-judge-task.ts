/** Record the process doing one Council task, through its inherited machine listener. */
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { z } from "zod";
import {
  CurrentTaskPerformanceRowSchema, HOST_FINGERPRINT_PRODUCER, JudgeWorkRatesSchema, TASK_PERFORMANCE_VERSION, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { summarizeClosedTaskProfile } from "@idhazh/host-probes";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { loadConfig } from "@idhazh/host-probes/config";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";
import type { CouncilCell, PreparedCellStartup, PreparedCosts } from "@idhazh/common-contracts";
import { JudgeCostsSchema } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY, councilShardSlots, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema, TASK_PERFORMANCE_PRODUCER,
} from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { readOwnedResponse } from "./read-owned-response";
import { PLANNER_BUNDLE } from "./council-preparation-files";
import {
  COUNCIL_MACHINE_PIPELINE, loadMachineRegistry, placeMachineBytes, readCouncilOpening, readMachineFile, retainCouncilMachineFile,
} from "./retain-council-machine-evidence";

const MachineSettings = z.strictObject({
  stateRoot: z.string().regex(/^backend\/var\/machine-task-[A-Za-z0-9_-]+\/state$/),
  timeoutMs: z.int().positive(),
  maxBytes: z.int().positive(),
});

type TaskOutcome = "success" | "error" | "cancelled";

function warn(step: string): void {
  console.error(`::warning title=Council judge telemetry::${step}`);
}

export async function measureCouncilJudge<Result extends PreparedCosts>(input: {
  root: string; env: NodeJS.ProcessEnv; startup: PreparedCellStartup; pid: number; signal: AbortSignal;
  execute: () => Promise<Result>;
  send?: (request: Request) => Promise<Response> | Response;
}): Promise<Result> {
  return measureCouncilTask({
    ...input, cell: input.startup.identity, trial: input.startup.trial, phase: "judge", costs: result => result,
  });
}

export function measureCouncilPreparation<Result>(input: {
  root: string; env: NodeJS.ProcessEnv; cell: CouncilCell; trial: boolean; signal: AbortSignal;
  execute: () => Promise<Result>;
}): Promise<Result> {
  return measureCouncilTask({ ...input, phase: "prepare", pid: process.pid });
}

export function measureCouncilSettlement<Result>(input: {
  root: string; env: NodeJS.ProcessEnv; cell: CouncilCell; trial: boolean; signal: AbortSignal;
  execute: () => Promise<Result>;
}): Promise<Result> {
  return measureCouncilTask({ ...input, phase: "settle", pid: process.pid });
}

async function measureCouncilTask<Result>(input: {
  root: string; env: NodeJS.ProcessEnv; cell: CouncilCell; trial: boolean; phase: "judge" | "prepare" | "settle";
  pid: number; signal: AbortSignal; execute: () => Promise<Result>;
  costs?: (result: Result) => PreparedCosts;
  send?: (request: Request) => Promise<Response> | Response;
}): Promise<Result> {
  const { root, env, pid, signal, cell, trial, phase, execute } = input;
  const origin = env.IDHAZH_MACHINE_API_ORIGIN;
  if (origin === undefined) return execute();
  const slots = councilShardSlots(cell, trial);
  const job = phase === "prepare" ? "draw" : phase === "settle" ? "save_council_results" : "judge";
  const workflow = phase !== "judge";
  const openingStore = phase === "prepare" ? PLANNER_BUNDLE : phase === "settle"
    ? `${COUNCIL_DIRECTORY}/outgoing/${job}` : trial ? `${slots.bundle}/${slots.invocation}` : slots.bundle;
  const store = !trial ? openingStore : phase === "settle" ? `${COUNCIL_DIRECTORY}/${slots.invocation}`
    : phase === "prepare" ? `${openingStore}/${slots.invocation}` : openingStore;
  const writer = WriterIdentitySchema.parse({
    run_id: cell.run_id, attempt: cell.attempt, git_sha: cell.git_sha, shard: cell.shard,
    job: null, pipeline_name: COUNCIL_MACHINE_PIPELINE, task_name: `${phase}-${cell.judge_id}`, producer: TASK_PERFORMANCE_PRODUCER,
  });
  const { job: _job, producer: _producer, ...requestWriter } = writer;
  const identity = { run_id: cell.run_id, pipeline_name: COUNCIL_MACHINE_PIPELINE, task_name: writer.task_name };
  const opening = WriterIdentitySchema.parse({
    ...writer, job, task_name: workflow ? job : writer.task_name,
    producer: HOST_FINGERPRINT_PRODUCER,
  });
  const openingDay = workflow ? cell.run_id.slice(0, 10) : cell.date;
  const date = cell.date;
  const task_kind = workflow ? "workflow-task" : "judge";
  const subject_id = workflow ? null : cell.judge_id;
  const machine = await prepareMachine();
  if (machine === undefined) return execute();

  async function prepareMachine() {
    try {
      const settings = await loadHonoSettings(root, "machine");
      if (origin !== apiOrigin(settings)) throw new Error("Machine origin does not match the committed listener");
      const limits = MachineSettings.parse({
        stateRoot: env.IDHAZH_MACHINE_API_STATE_ROOT,
        timeoutMs: Number(env.IDHAZH_MACHINE_API_TIMEOUT_MS),
        maxBytes: Number(env.IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES),
      });
      const registry = await loadMachineRegistry(root);
      const config = await loadConfig(join(root, "config", "host-probes.json"));
      return { limits, registry, config };
    } catch {
      warn("Inherited machine listener is unavailable; judging is not retried");
      return undefined;
    }
  }
  const { limits, registry, config } = machine;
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

  let hostUnitId: string | null = null;
  try {
    const found = await readCouncilOpening({ root, registry, store: openingStore, date: openingDay, writer: opening });
    if (found !== undefined) {
      await placeMachineBytes(root, `${limits.stateRoot}/${found.receipt.path}`, found.bytes);
      hostUnitId = found.envelope.unit_id;
    }
  } catch {
    warn("Opening fingerprint could not be verified; judging continues without a task receipt");
    return execute();
  }

  async function openProfile() {
    try {
      const process = readProcessIdentity(pid, config.max_proc_bytes, {});
      if (process.value === null) throw new Error("Judge PID and start ticks are unavailable");
      const target = { pid, start_ticks: process.value.start_ticks };
      const started = StartTaskProfileResponseSchema.parse(await post(START_TASK_PROFILE_PATH, { identity, target }, signal));
      if (started.status !== "started") return undefined;
      if (!isDeepStrictEqual(started.target, target)) throw new Error("Profile did not pin the Hono worker");
      return started;
    } catch {
      warn("Could not profile the owned judge process");
      return undefined;
    }
  }

  const profile = await openProfile();
  const finish = startTaskTimer();
  let facts: PreparedCosts | undefined;
  let outcome: TaskOutcome = "error";
  let attempted = false;
  try {
    signal.throwIfAborted();
    attempted = true;
    const result = await execute();
    facts = input.costs?.(result);
    outcome = facts?.outcome === "stopped_on_deadline" ? "cancelled" : "success";
    return result;
  } catch (error) {
    if (!workflow && error instanceof PreparedWorkRefused) attempted = false;
    throw error;
  } finally {
    const timing = finish();
    if (signal.aborted) outcome = "cancelled";
    if (profile !== undefined) {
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
        if (attempted) await record(timing, summarizeClosedTaskProfile(stopped.profile));
      } catch { warn("Could not retain a verified judge task measurement; judging was not retried"); }
    }
  }

  async function record(timing: ReturnType<ReturnType<typeof startTaskTimer>>, resources: ReturnType<typeof summarizeClosedTaskProfile>) {
    const costs = facts === undefined ? {} : JudgeCostsSchema.parse({
      model_calls: facts.model_calls, tokens_in: facts.tokens_in, tokens_out: facts.tokens_out,
      model_seconds: facts.model_seconds,
    });
    const rates = facts?.drawn_pairs_per_minute === undefined ? {} : JudgeWorkRatesSchema.parse({
      drawn_pairs_per_minute: facts.drawn_pairs_per_minute,
      cgroup_nr_throttled: facts.cgroup_nr_throttled,
      cgroup_throttled_usec: facts.cgroup_throttled_usec,
    });
    const ledger = "task-performance";
    const response = RecordTaskPerformanceResponseSchema.parse(await post(RECORD_TASK_PERFORMANCE_PATH, {
      date, writer: requestWriter,
      measurement: { ...resources, ...timing, ...costs, ...rates, outcome, host_unit_id: hostUnitId, task_kind, subject_id },
    }));
    if (response.status !== "written") return;
    const [expected] = response.files;
    const file = await readMachineFile({
      root, registry, state: limits.stateRoot, path: expected.path, date, writer, ledger,
      contract: { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION },
    });
    const { row } = file;
    if (!isDeepStrictEqual(file.receipt, expected) || row.host_unit_id !== hostUnitId
      || row.task_kind !== task_kind || row.subject_id !== subject_id || row.outcome !== outcome
      || !isDeepStrictEqual(row, CurrentTaskPerformanceRowSchema.parse(response.row))) {
      throw new Error("Judge task measurement does not match its receipt and host");
    }
    await retainCouncilMachineFile({ root, store, date, writer, file, ledger });
  }
}
