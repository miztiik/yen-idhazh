/** Recover one immutable task receipt from retained same-launch evidence. */
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { ReadTaskPerformanceRowSchema, TaskPerformanceRawContracts } from "@idhazh/common-contracts";
import type { StoredTaskPerformanceRow } from "@idhazh/common-contracts";
import { readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { TASK_PERFORMANCE_PRODUCER, verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import { createDigestMachine } from "./record-digest-performance";

export async function readDigestTaskReceipt(
  machine: Awaited<ReturnType<typeof createDigestMachine>>,
  taskName: string,
  retainedRoot: string,
) {
  const catalog = parseLedgerCatalog(await Bun.file(machine.registryPath).json());
  const families = catalog.families.filter(family => family.ledgers.some(ledger => ledger.name === "task-performance"));
  const family = families[0];
  const entries = family?.ledgers.filter(ledger => ledger.name === "task-performance") ?? [];
  const entry = entries[0];
  if (families.length !== 1 || family === undefined || entries.length !== 1 || entry?.grain !== "raw-and-compact") {
    throw new Error("Task Performance is not uniquely registered for receipt reuse");
  }
  const registration: LedgerRegistration = {
    name: entry.name, family: family.name, grain: "raw-and-compact",
    lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
  };
  const execution = machine.execution;
  const writer = {
    run_id: execution.run_id, attempt: execution.attempt, pipeline_name: execution.pipeline_name,
    task_name: taskName, shard: execution.shard, git_sha: execution.git_sha,
  };
  let found: { status: "written"; row: ReturnType<typeof ReadTaskPerformanceRowSchema.parse>;
    files: [PersistedLedgerFile] } | undefined;
  for await (const file of readPrivateRawDay<StoredTaskPerformanceRow>(
    retainedRoot, registration, machine.date, TaskPerformanceRawContracts,
  )) {
    const identity = file.envelope.identity;
    if (identity.task_name !== taskName) continue;
    if (found !== undefined || file.rows.length !== 1 || identity.run_id !== writer.run_id
      || identity.attempt !== writer.attempt || identity.pipeline_name !== writer.pipeline_name
      || identity.shard !== writer.shard || identity.git_sha !== writer.git_sha
      || identity.job !== null || identity.producer !== TASK_PERFORMANCE_PRODUCER) {
      throw new Error("Prior task receipt conflicts with the trusted recording slot");
    }
    const row = ReadTaskPerformanceRowSchema.parse(file.rows[0]?.row);
    if (row.date !== machine.date || row.run_id !== writer.run_id || row.pipeline_name !== writer.pipeline_name
      || row.task_name !== taskName || row.shard !== writer.shard) {
      throw new Error("Prior task row conflicts with the trusted recording slot");
    }
    await verifyTaskPerformanceReceipt({
      outputRoot: retainedRoot, registryPath: machine.registryPath, writer, row, receipt: file.receipt,
    });
    found = { status: "written", row, files: [file.receipt] };
  }
  return found;
}
