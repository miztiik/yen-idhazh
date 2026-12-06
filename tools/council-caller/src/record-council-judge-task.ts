/** Record the real owned Judge API worker using the inherited machine listener and exact Parquet receipts. */
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { z } from "zod";
import {
  CurrentTaskPerformanceRowSchema, HOST_FINGERPRINT_PRODUCER, HOST_HARDWARE_VERSION,
  HostHardwareRowSchema, Sha256Schema, TASK_PERFORMANCE_VERSION, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { summarizeClosedTaskProfile } from "@idhazh/host-probes";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { loadConfig } from "@idhazh/host-probes/config";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";
import { verifyPrivateRawFile, writeAtomically } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerRowContract } from "@idhazh/ledger-file-writer";
import type { PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import { JudgeCostsSchema } from "@idhazh/model-guardrails/prepared-contracts";
import { councilDestination, councilShardSlots, measureBytes, readCouncilFile } from "@idhazh/model-guardrails/prepared-files";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema, TASK_PERFORMANCE_PRODUCER,
} from "@idhazh/task-performance/api";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { readCouncilJson } from "./load-council-cell";
import { readOwnedResponse } from "./read-owned-response";

const Pipeline = "council";
const PublicationReceiptSchema = z.strictObject({
  version: z.literal("2026-10-09"),
  identity: WriterIdentitySchema,
  writes: z.record(z.string(), Sha256Schema),
});
const RegistrySchema = z.object({ families: z.array(z.object({
  name: z.string(), lifecycle_status: z.enum(["active", "paused", "retired"]),
  ledgers: z.array(z.object({ name: z.string(), grain: z.string(), prefix: z.array(z.string()).nullable() })),
})) });
const MachineSettings = z.strictObject({
  stateRoot: z.string().regex(/^backend\/var\/machine-task-[A-Za-z0-9_-]+\/state$/),
  timeoutMs: z.int().positive(),
  maxBytes: z.int().positive(),
});

type MachineLedger = "task-performance" | "host-fingerprint";
type TaskOutcome = "success" | "error" | "cancelled";
function registrationOf(registry: z.infer<typeof RegistrySchema>, name: MachineLedger): LedgerRegistration {
  const family = registry.families.find(candidate => candidate.name === name);
  const ledger = family?.ledgers.find(candidate => candidate.name === name);
  if (family === undefined || ledger?.grain !== "raw-and-compact" || !isDeepStrictEqual(ledger.prefix, [name])) {
    throw new Error("Machine ledger is outside its admitted raw path");
  }
  return { name, family: family.name, grain: ledger.grain, prefix: [name], lifecycle_status: family.lifecycle_status };
}

function receiptPath(writer: WriterIdentity, day: string, ledger: MachineLedger) {
  return `machine-receipts/${day}/${writer.pipeline_name}-${writer.task_name}-${writer.shard}-${ledger}.json`;
}

async function readEvidence<T extends object>(input: {
  root: string; state: string; path: string; ledger: LedgerRegistration; date: string;
  writer: WriterIdentity; contract: LedgerRowContract<T>;
}) {
  const match = /^raw\/[^/]+\/\d{4}\/\d{2}\/\d{2}\/([0-9a-f-]{36})\.parquet$/.exec(input.path);
  const id = z.uuid({ version: "v8" }).parse(match?.[1]);
  const expected = `raw/${input.ledger.name}/${input.date.replaceAll("-", "/")}/${id}.parquet`;
  if (input.path !== expected) throw new Error("Machine evidence is outside its exact path");
  const bytes = await readCouncilFile(input.root, `${input.state}/${expected}`);
  const file = await verifyPrivateRawFile(bytes, id, input.ledger, input.date, input.contract);
  if (file.rows.length !== 1 || !isDeepStrictEqual(file.envelope.identity, input.writer)) {
    throw new Error("Machine evidence belongs to another task");
  }
  return { ...file, bytes };
}

function warn(step: string): void {
  console.error(`::warning title=Council judge telemetry::${step}`);
}

export async function measureCouncilJudge(input: {
  root: string; env: NodeJS.ProcessEnv; startup: PreparedJudgeStartup; pid: number; signal: AbortSignal;
  execute: () => Promise<PreparedJudgeResult>;
  send?: (request: Request) => Promise<Response> | Response;
}): Promise<PreparedJudgeResult> {
  const { root, env, pid, signal, startup, execute } = input;
  const origin = env.IDHAZH_MACHINE_API_ORIGIN;
  if (origin === undefined) return execute();
  const { identity: cell, trial } = startup;
  const slots = councilShardSlots(cell, trial);
  const store = trial ? `${slots.bundle}/${slots.invocation}` : slots.bundle;
  const writer = WriterIdentitySchema.parse({
    run_id: cell.run_id, attempt: cell.attempt, git_sha: cell.git_sha, shard: cell.shard,
    job: null, pipeline_name: Pipeline, task_name: `judge-${cell.judge_id}`, producer: TASK_PERFORMANCE_PRODUCER,
  });
  const { job: _job, producer: _producer, ...requestWriter } = writer;
  const identity = { run_id: cell.run_id, pipeline_name: Pipeline, task_name: writer.task_name };
  const opening = WriterIdentitySchema.parse({ ...writer, job: "judge", producer: HOST_FINGERPRINT_PRODUCER });
  const date = cell.date;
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
      const registry = RegistrySchema.parse(await readCouncilJson(root, "config/ledgers.json"));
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

  let hostUnitId = null;
  try {
    const relativeReceipt = `${store}/${receiptPath(opening, date, "host-fingerprint")}`;
    const receipt = PublicationReceiptSchema.parse(await readCouncilJson(root, relativeReceipt));
    const entries = Object.entries(receipt.writes);
    const entry = entries[0];
    if (!isDeepStrictEqual(receipt.identity, opening) || entries.length !== 1 || !entry?.[0].startsWith("state/")) {
      throw new Error("Opening fingerprint receipt belongs to another runner");
    }
    const [path, digest] = entry;
    const found = await readEvidence({
      root, state: `${store}/state`, path: path.slice("state/".length), date, writer: opening,
      ledger: registrationOf(registry, "host-fingerprint"),
      contract: { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION },
    });
    if (measureBytes(found.bytes).sha256 !== digest) throw new Error("Opening fingerprint bytes changed");
    const destination = await councilDestination(root, `${limits.stateRoot}/${found.receipt.path}`, true);
    try {
      const prior = await readCouncilFile(root, `${limits.stateRoot}/${found.receipt.path}`);
      if (!prior.equals(found.bytes)) throw new Error("Machine input already contains different opening bytes");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      await writeAtomically(destination, found.bytes);
    }
    hostUnitId = found.envelope.unit_id;
  } catch {
    warn("Opening fingerprint unavailable; record no host link");
  }

  const process = readProcessIdentity(pid, config.max_proc_bytes, {});
  const target = process.value === null ? null : { pid, start_ticks: process.value.start_ticks };
  let handle: string | undefined;
  if (target !== null) {
    try {
      const started = StartTaskProfileResponseSchema.parse(await post(START_TASK_PROFILE_PATH, { identity, target }, signal));
      if (started.status === "started") {
        handle = started.handle;
        if (!isDeepStrictEqual(started.target, target)) throw new Error("Profile did not pin the Hono worker");
      }
    } catch { warn("Could not profile the owned judge process"); }
  } else warn("Could not verify the owned judge PID and start ticks");

  const finish = startTaskTimer();
  let result: PreparedJudgeResult | undefined;
  let outcome: TaskOutcome = "error";
  try {
    signal.throwIfAborted();
    result = await execute();
    outcome = result.outcome === "stopped_on_deadline" ? "cancelled" : "success";
    return result;
  } finally {
    const timing = finish();
    if (signal.aborted) outcome = "cancelled";
    let resources: Partial<ReturnType<typeof summarizeClosedTaskProfile>> = {};
    if (handle !== undefined) {
      try {
        const stopped = StopTaskProfileResponseSchema.parse(await post(STOP_TASK_PROFILE_PATH, { handle, outcome }));
        if (stopped.status !== "stopped" || stopped.handle !== handle || stopped.end_reason !== "explicit_stop"
          || stopped.profile.outcome !== outcome || !isDeepStrictEqual(stopped.profile.identity, identity)
          || stopped.profile.processes.worker.closing.pid !== pid
          || stopped.profile.processes.worker.closing.start_ticks !== target?.start_ticks) {
          throw new Error("Closed profile differs from the owned worker or work outcome");
        }
        resources = summarizeClosedTaskProfile(stopped.profile);
      } catch { warn("Could not verify the closed judge process profile"); }
    }
    try {
      const costs = result === undefined ? {} : JudgeCostsSchema.parse({
        model_calls: result.model_calls, tokens_in: result.tokens_in, tokens_out: result.tokens_out,
        model_seconds: result.model_seconds,
      });
      const response = RecordTaskPerformanceResponseSchema.parse(await post(RECORD_TASK_PERFORMANCE_PATH, {
        date, writer: requestWriter,
        measurement: { ...resources, ...timing, ...costs, outcome, host_unit_id: hostUnitId, task_kind: "judge", subject_id: cell.judge_id },
      }));
      if (response.status === "written") {
        const [expected] = response.files;
        const verified = await readEvidence({
          root, state: limits.stateRoot, path: expected.path, date, writer,
          ledger: registrationOf(registry, "task-performance"),
          contract: { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION },
        });
        const row = verified.rows[0]?.row;
        if (!isDeepStrictEqual(verified.receipt, expected) || row?.host_unit_id !== hostUnitId
          || row.task_kind !== "judge" || row.subject_id !== cell.judge_id || row.outcome !== outcome
          || !isDeepStrictEqual(row, CurrentTaskPerformanceRowSchema.parse(response.row))) {
          throw new Error("Judge task measurement does not match its receipt and host");
        }
        const path = `state/${expected.path}`;
        const receipt = PublicationReceiptSchema.parse({
          version: "2026-10-09", identity: writer, writes: { [path]: measureBytes(verified.bytes).sha256 },
        });
        const target = await councilDestination(root, `${store}/${path}`);
        await writeAtomically(target, verified.bytes);
        await writeAtomically(await councilDestination(root, `${store}/${receiptPath(writer, date, "task-performance")}`),
          Buffer.from(JSON.stringify(receipt), "utf8"));
      }
    } catch { warn("Could not retain a verified judge task measurement; judging was not retried"); }
  }
}
