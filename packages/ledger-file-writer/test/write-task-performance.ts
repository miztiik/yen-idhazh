/** Writes named Task Performance Parquet for the Python readback gate. */
import {
  MachineRamTaskPerformanceRowContract, StoredTaskPerformanceRowSchema, TaskPerformanceRawContracts,
} from "@idhazh/common-contracts";
import type { StoredTaskPerformanceRow } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";

const outputRoot = process.argv[2];
if (outputRoot === undefined) throw new Error("a test output root is required");
const { rows, registryEntry, ledgerSettings, attempt, ramOnlyTasks } = await Bun.stdin.json() as {
  rows: unknown[];
  registryEntry: LedgerRegistration;
  ledgerSettings: LedgerSettings;
  attempt: number;
  ramOnlyTasks: string[];
};
const paths = [];
for (const input of rows) {
  const parsed = StoredTaskPerformanceRowSchema.parse(input);
  const rowContract = ramOnlyTasks?.includes(parsed.task_name) ? MachineRamTaskPerformanceRowContract
    : TaskPerformanceRawContracts.find(contract => contract.schema.safeParse(input).success);
  if (rowContract === undefined) throw new Error("expected a versioned raw task schema");
  const row = rowContract.schema.parse(input);
  const result = await persistLedger<StoredTaskPerformanceRow>({
    ledger: "task-performance",
    rowContract,
    rows: [row], outputRoot, registryEntry, ledgerSettings, period: { tier: "raw", covers: row.date },
    writerContext: {
      run_id: row.run_id, pipeline_name: row.pipeline_name, task_name: row.task_name, shard: row.shard,
      attempt, job: null, producer: "tests.task-performance", git_sha: "a".repeat(40),
    },
  });
  if (result.status !== "written" || result.files.length !== 1) {
    throw new Error(`expected one Parquet for ${row.task_name}`);
  }
  paths.push(result.files[0]!.path);
}
process.stdout.write(`${JSON.stringify(paths)}\n`);
