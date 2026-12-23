/** Which validated rows, with their identities, does one committed ledger file hold, whatever layout it was written in? */
import type { StoredLedgerRow } from "./ledger-types";
import { verifyStoredLedgerFile } from "./verify-stored-ledger-file";
import type { ReadStoredLedgerFileInput, StoredLedgerFileFacts } from "./verify-stored-ledger-file";

export type { ReadStoredLedgerFileInput } from "./verify-stored-ledger-file";

export type StoredLedgerFile<Row extends object> = StoredLedgerFileFacts & Readonly<{
  rows: readonly StoredLedgerRow<Row>[];
}>;

export async function readStoredLedgerFile<Row extends object>(
  input: ReadStoredLedgerFileInput<Row>,
): Promise<StoredLedgerFile<Row>> {
  const rows: StoredLedgerRow<Row>[] = [];
  const { facts } = await verifyStoredLedgerFile(input, row => { rows.push(row); });
  return { ...facts, rows };
}
