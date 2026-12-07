/** Verify the original runner's named opening and closed task receipts before sealing them. */
import { HOST_FINGERPRINT_PRODUCER, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { CouncilSelection, WriterIdentity } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY } from "@idhazh/serve-pipeline-apis/council-files";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { boundsBundle, cellBundle, plannerBundle } from "./admit-council-artifacts";
import type { admitCouncilArtifacts } from "./admit-council-artifacts";
import {
  COUNCIL_MACHINE_PIPELINE, loadMachineRegistry, machineReceiptPath, readCouncilOpening, readCouncilTask,
} from "./retain-council-machine-evidence";

type Admission = Awaited<ReturnType<typeof admitCouncilArtifacts>>;
type VerifiedMachine = Pick<NonNullable<Awaited<ReturnType<typeof readCouncilOpening>>>, "receipt" | "bytes">;
type Task = { name: string; date: string; kind: Parameters<typeof readCouncilTask>[0]["kind"]; subject?: string };
type Job = "job_bounds" | "draw" | "judge" | "save_council_results";
type Runner = { name: string; job: Job; opened: string; shard: number; task: string; tasks: readonly Task[] };
const workflowTask = (name: string, date: string): Task => ({ name, date, kind: "workflow-task" });
const collectorStore = `${COUNCIL_DIRECTORY}/outgoing/save_council_results`;

export function councilMachineAdmission(root: string, selection: CouncilSelection) {
  const { run_id, attempt, git_sha } = selection;
  const opened = run_id.slice(0, 10);
  const active = selection.judges.filter(judge => judge.status === "active");
  const activeDays = new Set([opened, ...active.flatMap(judge => judge.dates)]);
  const phaseTasks = (phase: "prepare" | "settle") => active.flatMap(judge =>
    judge.dates.map(date => workflowTask(`${phase}-${judge.tenant}`, date)));
  const bounds = { name: boundsBundle(selection), job: "job_bounds", opened, shard: 0, task: "job_bounds",
    tasks: [workflowTask("job_bounds", opened)] } satisfies Runner;
  const planner = { name: plannerBundle(selection), job: "draw", opened, shard: 0, task: "draw",
    tasks: phaseTasks("prepare") } satisfies Runner;
  const settlement = { name: collectorStore, job: "save_council_results", opened, shard: 0,
    task: "save_council_results", tasks: phaseTasks("settle") } satisfies Runner;
  function writer(runner: Runner, task?: Task): WriterIdentity {
    return WriterIdentitySchema.parse({
      run_id, attempt, git_sha, shard: runner.shard, pipeline_name: COUNCIL_MACHINE_PIPELINE,
      job: task === undefined ? runner.job : null, task_name: task?.name ?? runner.task,
      producer: task === undefined ? HOST_FINGERPRINT_PRODUCER : TASK_PERFORMANCE_PRODUCER,
    });
  }
  const markers = (runner: Runner) => [
    machineReceiptPath({ date: runner.opened, writer: writer(runner) }, "host-fingerprint"),
    ...runner.tasks.map(task => machineReceiptPath({ date: task.date, writer: writer(runner, task) }, "task-performance")),
  ];
  const extraMarkers = new Map<string, string[]>([[bounds.name, markers(bounds)], [planner.name, markers(planner)]]);
  const worker = ({ cell, matrix }: Pick<Admission["candidates"][number], "cell" | "matrix">): Runner => {
    const task = `judge-${cell.judge_id}`;
    return {
      name: cellBundle(cell), job: "judge", opened: cell.date, shard: cell.shard, task,
      tasks: [
        { name: task, date: cell.date, kind: "judge", subject: cell.judge_id },
        ...(matrix.runs_model ? [{ name: `serve-${cell.judge_id}`, date: cell.date, kind: "model-serving" as const }] : []),
      ],
    };
  };
  for (const judge of active) {
    for (const date of judge.dates) {
      for (let shard = 0; shard < judge.shards; shard++) {
        const cell = { run_id, attempt, git_sha, date, shard, shards: judge.shards, judge_id: judge.tenant };
        const describe = worker({ cell, matrix: { tenant: judge.tenant, date, shard, shards: judge.shards, runs_model: judge.model !== null } });
        extraMarkers.set(describe.name, markers(describe));
      }
    }
  }
  let registered: ReturnType<typeof loadMachineRegistry> | undefined;
  async function receipts(runner: Runner, store: string) {
    const registry = await (registered ??= loadMachineRegistry(root));
    const opening = await readCouncilOpening({ root, registry, store, date: runner.opened, writer: writer(runner) });
    const files: VerifiedMachine[] = opening === undefined ? [] : [opening];
    for (const task of runner.tasks) {
      const found = await readCouncilTask({
        root, registry, store, date: task.date, writer: writer(runner, task),
        kind: task.kind, ...(task.subject === undefined ? {} : { subject: task.subject }), hostUnit: opening?.envelope.unit_id ?? null,
      });
      if (found !== undefined) files.push(found);
    }
    return files;
  }
  return {
    extraMarkers,
    taskScopes: [...activeDays].sort().map(date => `state/raw/task-performance/${date.replaceAll("-", "/")}`),
    async beforeSettlement(admission: Admission) {
      const files: VerifiedMachine[] = [];
      if (active.length !== 0) {
        for (const runner of [bounds, planner, ...admission.candidates.filter(item => !item.trial).map(worker)]) {
          const store = admission.downloads.get(runner.name);
          if (store !== undefined) files.push(...await receipts(runner, store));
        }
        files.push(...await receipts({ ...settlement, tasks: [] }, settlement.name));
      }
      return files;
    },
    async afterSettlement() {
      if (active.length === 0) return [];
      const files = await receipts(settlement, settlement.name);
      return files.filter(file => file.receipt.path.startsWith("raw/task-performance/"));
    },
  };
}
