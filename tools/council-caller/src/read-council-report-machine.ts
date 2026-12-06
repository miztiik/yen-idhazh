/** Open only the saved observations whose Council runner and native writer can be verified. */
import { HOST_FINGERPRINT_PRODUCER, WriterIdentitySchema } from "@idhazh/common-contracts";
import { parseMachineServerEvidence } from "@idhazh/host-probes/machine-evidence";
import { COUNCIL_DIRECTORY } from "@idhazh/model-guardrails/prepared-contracts";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { reportIncoming, reportMachineFile, reportSlots } from "./council-report-slots";
import type { ReportWriter } from "./council-report-slots";
import type { CouncilReport } from "./read-council-report";
import { observe, reportFile, reportText } from "./read-council-report-proof";
import { reportWorkRoot } from "./read-council-report-work";
import {
  COUNCIL_MACHINE_PIPELINE, loadMachineRegistry, readCouncilOpening, readCouncilTask,
} from "./retain-council-machine-evidence";

type Job = ReportWriter["job"];
type Task = {
  name: string; date: string; store: string[];
  kind: Parameters<typeof readCouncilTask>[0]["kind"]; subject?: string;
};
const workflowTask = (name: string, date: string, store: string[]): Task => ({ name, date, store, kind: "workflow-task" });

async function fromNamedStore<T>(stores: string[], read: (store: string) => Promise<T | undefined>) {
  let result: T | undefined;
  for (const store of stores) {
    const found = await read(store);
    if (found !== undefined) {
      if (result !== undefined) throw new Error("Council machine evidence has two locations");
      result = found;
    }
  }
  return result;
}

export async function readCouncilMachineReport(root: string, report: CouncilReport) {
  const { invocation, openedOn } = report;
  const registry = await observe(() => loadMachineRegistry(root));
  const incoming = [report.bounds, report.planner, ...report.workerSources];
  const scopes = incoming.map(item => {
    const stores = [`${reportIncoming}/${item.artifact}`, reportIncoming];
    const binding = item.proof;
    return {
      writer: item.writer, stores,
      readServer: () => {
        if (binding.state === "invalid") throw new Error("Machine observation proof was rejected");
        return binding.state === "recorded" ? binding.value.machine() : undefined;
      },
    };
  });
  const settlement = { job: "save_council_results" } as const;
  scopes.push({
    writer: settlement, stores: [`${COUNCIL_DIRECTORY}/outgoing/save_council_results`],
    readServer: () => report.collectorOwned
      ? reportFile(root, `${reportSlots(settlement).outgoing}/${reportMachineFile}`) : undefined,
  });
  const labels: Record<Job, string> = {
    job_bounds: "Job bounds", draw: "Planning", judge: "Judge", save_council_results: "Collection",
  };
  return Promise.all(scopes.map(async ({ writer, stores: bundleStores, readServer }) => {
    const job = writer.job;
    const cell = job === "judge" ? writer : undefined;
    const date = cell?.date ?? openedOn;
    const shard = cell?.shard ?? 0;
    const task_name = cell === undefined ? job : `judge-${cell.tenant}`;
    const cellDay = cell === undefined ? undefined : report.dates.find(day => day.tenant === cell.tenant && day.day === cell.date);
    const stores = cellDay?.trial ? bundleStores.map(base => `${base}/${reportWorkRoot(invocation, cellDay)}`) : bundleStores;
    const runner = cell === undefined ? labels[job] : `${cell.tenant} ${cell.date} shard ${cell.shard}${cellDay?.trial ? " (trial)" : ""}`;
    const tasks: Task[] = job === "job_bounds" ? [workflowTask(job, date, stores)]
      : cell !== undefined ? [
        { name: task_name, date, store: stores, kind: "judge", subject: cell.tenant },
        ...(cell.runs_model ? [{ name: `serve-${cell.tenant}`, date, store: stores, kind: "model-serving" as const }] : []),
      ] : report.dates.map(day => workflowTask(`${job === "draw" ? "prepare" : "settle"}-${day.tenant}`, day.day,
        !day.trial ? stores : job === "draw"
          ? stores.map(base => `${base}/${reportWorkRoot(invocation, day)}`)
          : [`${COUNCIL_DIRECTORY}/${reportWorkRoot(invocation, day)}`]));
    const server = await observe(async () => {
      const bytes = await readServer();
      if (bytes === undefined) return undefined;
      const saved = parseMachineServerEvidence(JSON.parse(reportText(bytes)), {
        run_id: report.platform, attempt: invocation.attempt,
      });
      if (saved.reported_profiles.some(({ identity }) => identity.run_id !== invocation.run_id
        || identity.pipeline_name !== COUNCIL_MACHINE_PIPELINE || !tasks.some(task => task.name === identity.task_name))) {
        throw new Error("Machine profile belongs to another job or task");
      }
      return saved;
    });
    const identity = { ...invocation, pipeline_name: COUNCIL_MACHINE_PIPELINE, shard };
    const host = await observe(async () => {
      if (registry.state !== "recorded") throw new Error("Machine ledger registration is unavailable");
      return fromNamedStore(stores, store => readCouncilOpening({
        root, registry: registry.value, store, date,
        writer: WriterIdentitySchema.parse({ ...identity, job, task_name, producer: HOST_FINGERPRINT_PRODUCER }),
      }));
    });
    const measurements = [];
    for (const task of tasks) {
      const evidence = await observe(async () => {
        if (registry.state !== "recorded" || host.state === "invalid") throw new Error("Machine scope could not be verified");
        return fromNamedStore(task.store, store => readCouncilTask({
          root, registry: registry.value, store, date: task.date, kind: task.kind,
          hostUnit: host.state === "recorded" ? host.value.envelope.unit_id : null,
          ...(task.subject === undefined ? {} : { subject: task.subject }),
          writer: WriterIdentitySchema.parse({
            ...identity, job: null, task_name: task.name, producer: TASK_PERFORMANCE_PRODUCER,
          }),
        }));
      });
      measurements.push({ task, evidence });
    }
    return { runner, date, server, host, measurements };
  }));
}

export type MachineReport = Awaited<ReturnType<typeof readCouncilMachineReport>>;
