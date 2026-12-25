/** Open and supervise Council machine evidence without taking ownership of the workflow command. */
import { join } from "node:path";
import { z } from "zod";
import { HOST_FINGERPRINT_PRODUCER, WriterIdentitySchema } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { captureMachineFingerprint } from "@idhazh/host-probes/machine-telemetry";
import { runRecordingTask, withMachineRecording } from "@idhazh/host-probes/recording-task";
import { COUNCIL_DIRECTORY, CouncilCellSchema, CouncilInvocationSchema } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots } from "@idhazh/model-guardrails/prepared-files";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { reportSlots, reportWriter } from "./council-report-slots";
import { readCouncilSelection } from "./load-council-cell";
import { measureProfiledCouncilTask } from "./record-council-task";
import {
  COUNCIL_MACHINE_PIPELINE, loadMachineRegistry, readCouncilOpening, retainCouncilMachineFile, verifyCouncilOpening,
} from "./retain-council-machine-evidence";
import { retainCouncilServerEvidence } from "./seal-council-report";

const PhaseSchema = z.enum(["job_bounds", "draw", "judge", "save_council_results"]);
const Decimal = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number);

function councilScope(env: NodeJS.ProcessEnv, mode: "capture" | "run") {
  const phase = PhaseSchema.parse(env.GITHUB_JOB);
  const invocation = CouncilInvocationSchema.parse({
    run_id: env.COUNCIL_RUN_ID, attempt: Decimal.parse(env.GITHUB_RUN_ATTEMPT ?? "1"), git_sha: env.GITHUB_SHA,
  });
  if (env.COUNCIL_COMMIT !== undefined && env.COUNCIL_COMMIT !== invocation.git_sha) {
    throw new Error("Council revision differs from the workflow revision");
  }
  const openingDay = z.iso.date().parse(invocation.run_id.slice(0, "YYYY-MM-DD".length));
  let date = openingDay;
  let accountingDays = [date];
  let shard = 0;
  let taskName: string = phase;
  let store = `${COUNCIL_DIRECTORY}/outgoing/${phase === "draw" ? "planner" : phase}`;
  if (phase === "judge") {
    const selected = readCouncilSelection(env, invocation);
    const judge = selected.judges.find(item => item.tenant === env.COUNCIL_TENANT && item.dates.includes(env.COUNCIL_DATE ?? ""));
    if (judge === undefined) throw new Error("Council runner is not in the selected judge/date scope");
    const cell = CouncilCellSchema.parse({
      ...invocation, judge_id: judge.tenant, date: env.COUNCIL_DATE,
      shard: Decimal.parse(env.COUNCIL_SHARD), shards: judge.shards,
    });
    if (cell.shard >= cell.shards) throw new Error("Council runner is outside its selected shard width");
    const trial = judge.status === "paused";
    const slots = councilShardSlots(cell, trial);
    ({ date, shard } = cell);
    accountingDays = [date];
    taskName = `judge-${cell.judge_id}`;
    store = trial ? `${slots.bundle}/${slots.invocation}` : slots.bundle;
  } else if (mode === "run" && phase !== "job_bounds") {
    const selected = readCouncilSelection(env, invocation);
    const selectedDays = [...new Set(selected.judges.flatMap(judge => judge.dates))].sort().reverse();
    accountingDays = [...new Set([openingDay, ...selectedDays])];
  }
  const execution = {
    ...invocation, pipeline_name: COUNCIL_MACHINE_PIPELINE, shard, runner_job: phase, accounting_days: accountingDays,
  };
  const writer = WriterIdentitySchema.parse({
    ...invocation, pipeline_name: execution.pipeline_name, shard, job: phase,
    task_name: taskName, producer: HOST_FINGERPRINT_PRODUCER,
  });
  return { date, execution, store, writer };
}

async function memoryEnabled(root: string, env: NodeJS.ProcessEnv) {
  return resolveTaskMemory(env.MEMORY_PROFILING, await loadTaskPerformanceSettings(join(root, "config", "idhazh.json")));
}

export async function captureCouncilRunner(input: { root: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }) {
  const { root, env } = input;
  if (env.IDHAZH_MACHINE_APIS_READY !== "true") return undefined;
  const { date, execution, store, writer } = councilScope(env, "capture");
  const registry = await loadMachineRegistry(root);
  const prior = await readCouncilOpening({ root, registry, store, date, writer });
  if (prior !== undefined) return prior.receipt;
  return withMachineRecording({
    ...input, scope: { execution, memoryEnabled: await memoryEnabled(root, env) },
    request: async ({ origin, stateRoot, signal, timeoutMs }) => {
      const response = await captureMachineFingerprint({
        configRoot: join(root, "config"), origin, date, writer, pid: process.pid,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      if (response?.status !== "written") return undefined;
      const [expected] = response.files;
      if (expected === undefined) throw new Error("Machine capture returned no completed file");
      const file = await verifyCouncilOpening({ root, registry, state: stateRoot, date, writer, expected, row: response.row });
      signal.throwIfAborted();
      await retainCouncilMachineFile({ root, store, date, writer, file, ledger: "host-fingerprint" });
      return file.receipt;
    },
  });
}

export async function runCouncilMachineTask(input: { root: string; env: NodeJS.ProcessEnv; command: readonly string[] }) {
  return runRecordingTask({
    ...input,
    configure: async () => {
      if (input.env.IDHAZH_MACHINE_APIS_READY !== "true") return undefined;
      const execution = councilScope(input.env, "run").execution;
      return {
        execution, memoryEnabled: await memoryEnabled(input.root, input.env),
        ...(execution.runner_job === "judge" ? { taskCgroup: "council-judge" as const } : {}),
        ...(input.env.COUNCIL_RETAIN_REPORT_EVIDENCE === "true" ? {
          retainServerEvidence: async (directory, run) => {
            const { outgoing } = reportSlots(reportWriter(input.env));
            await retainCouncilServerEvidence(input.root, directory, outgoing, run);
          },
        } : {}),
      };
    },
  });
}

export function measureCouncilBounds<Result>(input: {
  root: string; env: NodeJS.ProcessEnv; signal: AbortSignal; execute: () => Promise<Result>;
}) {
  if (input.env.IDHAZH_MACHINE_API_ORIGIN === undefined) return input.execute();
  const { date, store, writer: opening } = councilScope(input.env, "run");
  if (opening.job !== "job_bounds") throw new Error("The Council bounds task must run in the bounds job");
  const writer = WriterIdentitySchema.parse({ ...opening, job: null, producer: TASK_PERFORMANCE_PRODUCER });
  return measureProfiledCouncilTask({
    ...input, pid: process.pid, date, store, writer, opening: { date, store, writer: opening },
    kind: "workflow-task", subject: null, warn: reason => writeLogLine(`::warning title=Council bounds telemetry::${reason}`),
  });
}

if (import.meta.main) {
  const [mode, separator, ...command] = Bun.argv.slice(2);
  const input = { root: process.cwd(), env: process.env };
  if (mode === "capture" && separator === undefined) {
    try { await captureCouncilRunner(input); }
    catch {
      writeLogLine("::warning title=Council machine telemetry::Could not retain the runner's opening fingerprint");
      process.exitCode = 1;
    }
  } else if (mode === "run" && separator === "--" && command.length > 0) {
    process.exitCode = await runCouncilMachineTask({ ...input, command });
  } else throw new Error("Expected capture or run -- <trusted workflow command>");
}
