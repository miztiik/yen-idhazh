/** How does a test read back the one report a visual-prune pass filed, verified the way every reader of the ledger verifies it? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { VisualPruneRowContract } from "@idhazh/common-contracts";
import type { VisualPruneRow } from "@idhazh/common-contracts";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { FileEnvelope } from "@idhazh/common-contracts";
import type { Pass } from "../src/declare-task-pass";
import { readLedgerDoor } from "../src/read-ledger-door";

/** The envelope and the one row of the raw file at this repository-relative path, which names its day and its file id. */
export async function readFiledReport(root: string, appended: string): Promise<{ envelope: FileEnvelope; row: VisualPruneRow }> {
  const [state, raw, ledger, year, month, day, name] = appended.split("/");
  if (state !== "state" || raw !== "raw" || ledger !== "visual-prunes" || name === undefined || !name.endsWith(".parquet")) {
    throw new Error("a report is a raw file of the visual-prunes ledger");
  }
  const door = await readLedgerDoor(join(root, "config"), "visual-prunes");
  const checked = await verifyPrivateRawFile(
    await readFile(join(root, ...appended.split("/"))), name.slice(0, -".parquet".length), door.registryEntry,
    `${year}-${month}-${day}`, VisualPruneRowContract,
  );
  const [only, ...more] = checked.rows;
  if (only === undefined || more.length > 0) throw new Error("a report file holds exactly one row");
  return { envelope: checked.envelope, row: only.row };
}

/** The report in the one file a pass appended, which is how many a pass files. */
export async function readReportOf(root: string, pass: Pass): Promise<{ envelope: FileEnvelope; row: VisualPruneRow }> {
  const [appended, ...more] = pass.appended;
  if (appended === undefined || more.length > 0) throw new Error(`a pass appends exactly one report, and this one appended ${pass.appended.length}`);
  return readFiledReport(root, appended);
}
