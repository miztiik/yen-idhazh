/** File each closed, trace-linked digest operation total once. */
import { measureDigestOperations } from "./measure-digest-operations";
import { createDigestMachine } from "./record-digest-performance";
import { readDigestTaskReceipt } from "./read-digest-task-receipt";

type Machine = Awaited<ReturnType<typeof createDigestMachine>>;

export async function recordDigestOperationTotals(
  machine: Machine,
  observations: ReturnType<typeof measureDigestOperations>,
  retainedRoot: string,
  trustedResume: boolean,
) {
  const { totals, unavailable } = observations.closeAvailable();
  if (totals.some(row => row.task_name === "work" || row.task_name === "serve-summarizer")) {
    throw new Error("Digest operation totals cannot replace workflow or serving records");
  }
  const results = await Promise.all(totals.map(async row => {
    try {
      const reused = await readDigestTaskReceipt(machine, row.task_name, retainedRoot);
      if (reused !== undefined) {
        if (!trustedResume) throw new Error("Retained operation requires a trusted same-launch scope");
        return { taskName: row.task_name, receipt: reused, reused: true as const };
      }
      return { taskName: row.task_name, receipt: await machine.record(row.task_name, row.measurement) };
    } catch (error) {
      return { taskName: row.task_name, receipt: undefined, error };
    }
  }));
  const missing = await Promise.all(unavailable.map(async taskName => {
    try {
      const reused = await readDigestTaskReceipt(machine, taskName, retainedRoot);
      if (reused !== undefined) {
        if (!trustedResume) throw new Error("Retained operation requires a trusted same-launch scope");
        return { taskName, receipt: reused, reused: true as const };
      }
      return { taskName, receipt: undefined, error: new Error("Operation timing has incomplete trace evidence") };
    } catch (error) {
      return { taskName, receipt: undefined, error };
    }
  }));
  return [...results, ...missing];
}
