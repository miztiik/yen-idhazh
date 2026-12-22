/** How do the summary rows of an item-health month reach the ledger door as raw files, and do they read back as they were written? */
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { ItemHealthSummaryRowContract } from "@idhazh/common-contracts";
import type { ItemHealthSummaryRow } from "@idhazh/common-contracts";
import { persistLedger, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import type { TaskContext } from "./declare-task-context";
import { ITEM_HEALTH_SUMMARY, ITEM_HEALTH_SUMMARY_LEDGER, summaryWriterOf } from "./declare-summary-writer";
import { STATE_DIRNAME, rawRootOf } from "./name-ledger-folders";
import type { DoorLedger } from "./read-door-ledger";

export type FiledSummaries = Readonly<{
  repoRoot: string;
  summary: DoorLedger;
  // The month the rows summarise, `YYYY-MM`.
  month: string;
  // The files the rows were filed in, repository-relative and POSIX.
  files: readonly string[];
  rows: readonly ItemHealthSummaryRow[];
}>;

/**
 * Reads each file back through the stored-row reader, which checks its envelope and its digest, and the ledger's own
 * settlement, and refuses unless the rows are the ones that were filed, in the same order. Nothing is reported as
 * filed on the strength of a write nobody checked.
 */
export async function verifyFiledSummaries(filed: FiledSummaries): Promise<void> {
  const read: ItemHealthSummaryRow[] = [];
  for (const path of filed.files) {
    const stored = await readStoredLedgerFile({
      root: join(filed.repoRoot, STATE_DIRNAME), path: path.slice(STATE_DIRNAME.length + 1), registration: filed.summary.door.registryEntry,
      admission: ITEM_HEALTH_SUMMARY.admission,
    });
    read.push(...ITEM_HEALTH_SUMMARY.settle([stored.rows]).rows.map(held => held.row));
  }
  if (!isDeepStrictEqual(read, filed.rows)) {
    throw new Error(`${rawRootOf(filed.summary.folders)}/${filed.month.slice(0, 4)}/${filed.month.slice(5, 7)} did not read back as it was written`);
  }
}

/**
 * File one month's summary rows, one raw file for each UTC day a row names, and read them back before returning
 * where they went. The door files each row under its own date, so the month is a decision the caller took and not a
 * folder. A month with no rows files nothing.
 */
export async function fileItemHealthSummaries(
  context: TaskContext, summary: DoorLedger, month: string, rows: readonly ItemHealthSummaryRow[],
): Promise<string[]> {
  const filed = await persistLedger({
    ledger: ITEM_HEALTH_SUMMARY_LEDGER,
    rowContract: ItemHealthSummaryRowContract,
    outputRoot: join(context.repo_root, STATE_DIRNAME),
    writerContext: summaryWriterOf(context),
    registryEntry: summary.door.registryEntry,
    ledgerSettings: summary.door.ledgerSettings,
    period: { tier: "raw", covers: `${month}-01` },
    rows,
  });
  if (rows.length > 0 && filed.status !== "written") {
    throw new Error(`the ledger door filed no summary for ${month}, and a month with rows is filed or the pass stops`);
  }
  // The door names each file below the state root it was given.
  const files = filed.files.map(file => `${STATE_DIRNAME}/${file.path}`);
  await verifyFiledSummaries({ repoRoot: context.repo_root, summary, month, files, rows });
  return files;
}
