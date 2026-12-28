/** Do the native reader, settlement and compaction preserve one verified Task Performance receipt per attempt? */
import assert from "node:assert/strict";
import { z } from "zod";
import {
  ReadTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION, TaskPerformanceRowSchema,
} from "@idhazh/common-contracts";
import type { TaskPerformanceRow } from "@idhazh/common-contracts";
import {
  LEDGER_DECLARATIONS, persistLedger, PersistedLedgerFileSchema, readStoredLedgerFile, taskPerformanceAdmission,
} from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { RecordTaskPerformanceResponseSchema, loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";

const EvidenceSchema = z.strictObject({
  results: z.array(RecordTaskPerformanceResponseSchema),
  historical_pack: PersistedLedgerFileSchema,
});

const state = z.string().min(1).parse(process.argv[2]);
const registryPath = new URL("../../../config/ledgers.json", import.meta.url);
const registration = await loadTaskPerformanceRegistration(registryPath);
const settings = (await loadTaskPerformanceSettings(new URL("../../../config/idhazh.json", import.meta.url))).ledger;
const evidence = EvidenceSchema.parse(await Bun.stdin.json());
const results = evidence.results.map(result => {
  if (result.status !== "written") throw new Error("Task Performance evidence must contain only written receipts");
  return result;
});

async function readReceipt(receipt: PersistedLedgerFile) {
  return readStoredLedgerFile({
    root: state, path: receipt.path, registration, admission: taskPerformanceAdmission,
  });
}

const files = await Promise.all(results.map(async (result, index) => {
  const receipt = result.files[0];
  const file = await readReceipt(receipt);
  assert.equal(file.envelope.writer, "idhazh_typescript.ledger.parquet", `result ${index} writer`);
  assert.equal(file.envelope.identity.producer, "host-probes", `result ${index} producer`);
  assert.equal(file.envelope.identity.job, null, `result ${index} job`);
  assert.equal(file.envelope.file_id, receipt.file_id, `result ${index} file identity`);
  assert.equal(file.envelope.unit_id, receipt.unit_id, `result ${index} unit identity`);
  assert.equal(file.envelope.content_sha256, receipt.content_sha256, `result ${index} content digest`);
  assert.equal(file.envelope.covers, receipt.covers, `result ${index} day`);
  assert.equal(file.envelope.row_schema_version, result.row.version, `result ${index} schema version`);
  assert.equal(file.rows.length, receipt.row_count, `result ${index} row count`);
  assert.deepEqual(file.rows.map(({ row }) => row), [result.row], `result ${index} row`);
  return file;
}));

const expected = results.map(result => ReadTaskPerformanceRowSchema.parse(result.row));
const expectedByTask = new Map(expected.map(row => [row.task_name, row]));
const historical = await readReceipt(evidence.historical_pack);
assert.equal(historical.rows.length, 1, "historical pack row count");
const historicalRow = historical.rows[0]!.row;
assert.deepEqual(historicalRow, expectedByTask.get(historicalRow.task_name), "historical row");
assert.equal(historicalRow["llamacpp:tokens_predicted_total"], null, "historical generation total");
assert.equal(historicalRow["llamacpp:tokens_predicted_seconds_total"], null, "historical generation time");
assert.equal(historicalRow.machine_memory_total_kib, null, "historical RAM total");
assert.equal(historical.envelope.row_schema_version, historicalRow.version, "historical schema version");
assert.equal(historical.envelope.content_sha256, evidence.historical_pack.content_sha256, "historical digest");

const declaration = LEDGER_DECLARATIONS["task-performance"];
const settled = declaration.settle(files.map(file => file.rows));
const packed = await persistLedger<TaskPerformanceRow>({
  ledger: declaration.ledger,
  rowContract: { schema: TaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION },
  outputRoot: state,
  writerContext: files[0]!.envelope.identity,
  registryEntry: registration,
  ledgerSettings: settings,
  period: { tier: "compact", period: "daily", covers: expected[0]!.date, builtFrom: files.length },
  rows: settled.rows,
});
if (packed.status !== "written" || packed.files.length !== 1) {
  throw new Error("Task Performance settlement did not write one compact file");
}
const packedFile = packed.files[0];
if (packedFile === undefined) throw new Error("Task Performance settlement omitted its compact receipt");
const readBack = await readReceipt(packedFile);
assert.deepEqual(
  new Map(readBack.rows.map(({ row }) => [row.task_name, row])),
  expectedByTask,
  "settled Task Performance rows",
);
