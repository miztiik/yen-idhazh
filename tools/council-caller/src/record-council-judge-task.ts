/** Record the process doing one Council task, through its inherited machine listener. */
import { HOST_FINGERPRINT_PRODUCER, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { CouncilCell, PreparedCellStartup, PreparedCosts } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY, councilShardSlots } from "@idhazh/serve-pipeline-apis/council-files";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { PLANNER_BUNDLE } from "./council-preparation-files";
import { measureProfiledCouncilTask, openCouncilTaskRecorder } from "./record-council-task";
import type { CouncilTaskReading } from "./record-council-task";
import { COUNCIL_MACHINE_PIPELINE } from "./retain-council-machine-evidence";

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

export async function recordCouncilServing(input: {
  root: string; env: NodeJS.ProcessEnv; cell: CouncilCell; trial: boolean; signal: AbortSignal;
  subject: string; reading: CouncilTaskReading;
}) {
  if (input.env.IDHAZH_MACHINE_API_ORIGIN === undefined) return;
  try {
    const scope = councilTaskScope(input.cell, input.trial, "serve");
    const recorder = await openCouncilTaskRecorder({ ...input, ...scope, kind: "model-serving", warn });
    await recorder?.record(input.reading, input.signal);
  } catch {
    warn("Serving observation could not be verified; work is not retried");
  }
}

async function measureCouncilTask<Result>(input: {
  root: string; env: NodeJS.ProcessEnv; cell: CouncilCell; trial: boolean; phase: "judge" | "prepare" | "settle";
  pid: number; signal: AbortSignal; execute: () => Promise<Result>;
  costs?: (result: Result) => PreparedCosts;
  send?: (request: Request) => Promise<Response> | Response;
}): Promise<Result> {
  const { env, cell, trial, phase, execute } = input;
  if (env.IDHAZH_MACHINE_API_ORIGIN === undefined) return execute();
  const workflow = phase !== "judge";
  return measureProfiledCouncilTask({
    ...input, ...councilTaskScope(cell, trial, phase),
    kind: workflow ? "workflow-task" : "judge", subject: workflow ? null : cell.judge_id, warn,
  });
}

function councilTaskScope(cell: CouncilCell, trial: boolean, phase: "judge" | "prepare" | "settle" | "serve") {
  const slots = councilShardSlots(cell, trial);
  const job = phase === "prepare" ? "draw" : phase === "settle" ? "save_council_results" : "judge";
  const openingStore = phase === "prepare" ? PLANNER_BUNDLE : phase === "settle"
    ? `${COUNCIL_DIRECTORY}/outgoing/${job}` : trial ? `${slots.bundle}/${slots.invocation}` : slots.bundle;
  const store = !trial ? openingStore : phase === "settle" ? `${COUNCIL_DIRECTORY}/${slots.invocation}`
    : phase === "prepare" ? `${openingStore}/${slots.invocation}` : openingStore;
  const writer = WriterIdentitySchema.parse({
    run_id: cell.run_id, attempt: cell.attempt, git_sha: cell.git_sha, shard: cell.shard,
    job: null, pipeline_name: COUNCIL_MACHINE_PIPELINE, task_name: `${phase}-${cell.judge_id}`, producer: TASK_PERFORMANCE_PRODUCER,
  });
  const opening = WriterIdentitySchema.parse({
    ...writer, job, task_name: job === "judge" ? `judge-${cell.judge_id}` : job,
    producer: HOST_FINGERPRINT_PRODUCER,
  });
  const openingDay = job === "judge" ? cell.date : cell.run_id.slice(0, 10);
  return { writer, date: cell.date, store, opening: { date: openingDay, writer: opening, store: openingStore } };
}
