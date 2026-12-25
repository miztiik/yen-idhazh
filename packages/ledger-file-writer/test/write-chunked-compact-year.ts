/** Writes one yearly task-performance compact file through the chunked writer, for the Python readback gate and the pinned-clock check. */
import { CurrentTaskPerformanceRowContract } from "@idhazh/common-contracts";
import type { RowIdentity, WriterIdentity } from "@idhazh/common-contracts";
import type { z } from "zod";
import { writeCompactLedgerFile } from "../src/write-compact-ledger-file";
import type { LedgerRegistration, LedgerSettings } from "../src/ledger-types";

type Row = z.infer<typeof CurrentTaskPerformanceRowContract.schema>;

const outputRoot = process.argv[2];
if (outputRoot === undefined) throw new Error("a test output root is required");
const request = await Bun.stdin.json() as {
  nowMs: number;
  period: { tier: "compact"; period: "yearly"; covers: string; builtFrom: number };
  writerContext: WriterIdentity;
  registryEntry: LedgerRegistration;
  ledgerSettings: LedgerSettings;
  chunks: { label: string; rows: { identity: RowIdentity; row: unknown }[] }[];
};
const result = await writeCompactLedgerFile<Row>({
  ledger: "task-performance", registryEntry: request.registryEntry, ledgerSettings: request.ledgerSettings,
  outputRoot, period: request.period, writerContext: request.writerContext,
  rowContract: CurrentTaskPerformanceRowContract, nowMs: request.nowMs,
  chunks: request.chunks.map(chunk => ({
    label: chunk.label,
    rows: chunk.rows.map(held => ({
      identity: held.identity,
      // A stored row always carries the three inventory columns, null when the writer did not measure them.
      row: CurrentTaskPerformanceRowContract.schema.parse({
        process_measurements: null, process_inventory_coverage: null, task_cgroup: null, ...(held.row as object),
      }),
    })),
  })),
});
process.stdout.write(`${JSON.stringify(result)}\n`);
