/** Which of the ledger writer's own file receipts are the files the persist route reported? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CanaryRunRowContract } from "@idhazh/common-contracts";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import { readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { PersistCanaryResultsResponse } from "./declare-canary-routes";

/**
 * The route reports a path, a byte size and a byte hash; delivery verification takes the writer's receipt.
 * Each reported file is read from the day the route wrote, checked against its report, and matched by path.
 * The day is one this run just wrote into its own scratch tree, so the read is bounded.
 */
export async function readWrittenCanaryReceipts(input: {
  stateRoot: string;
  registration: LedgerRegistration;
  date: string;
  files: Extract<PersistCanaryResultsResponse, { status: "written" }>["files"];
}): Promise<PersistedLedgerFile[]> {
  const reported = new Map(input.files.map(file => [file.path, file]));
  const receipts: PersistedLedgerFile[] = [];
  for await (const file of readPrivateRawDay<CanaryRunRow>(
    input.stateRoot, input.registration, input.date, CanaryRunRowContract,
  )) {
    const claim = reported.get(file.receipt.path);
    if (claim === undefined) continue;
    const bytes = await readFile(join(input.stateRoot, claim.path));
    if (bytes.byteLength !== claim.size_bytes || createHash("sha256").update(bytes).digest("hex") !== claim.sha256) {
      throw new Error(`The canary results file ${claim.path} differs from the receipt the route reported`);
    }
    receipts.push(file.receipt);
  }
  if (receipts.length !== reported.size) {
    throw new Error("The persist route reported a canary results file that is not in the day it wrote");
  }
  return receipts;
}
