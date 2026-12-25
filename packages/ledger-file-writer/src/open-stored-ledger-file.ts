/** Which rows does one verified ledger file hold for one month, decoding only the row groups that carry that month? */
import { MonthStampSchema } from "@idhazh/common-contracts";
import { admitStoredLedgerRow } from "./admit-stored-ledger-row";
import type { StoredLedgerRow } from "./ledger-types";
import { decodeStoredColumns } from "./parquet/decode-stored-columns";
import { collectGarbage, createGarbagePacer } from "./parquet/pace-garbage-collection";
import { batchesOf, decodeStoredRowGroup, verifyStoredLedgerFile } from "./verify-stored-ledger-file";
import type { ReadStoredLedgerFileInput, StoredLedgerFileFacts } from "./verify-stored-ledger-file";

export type OpenedStoredLedgerFile<Row extends object> = StoredLedgerFileFacts & Readonly<{
  /** The month's rows in file order, decoded afresh on every call from the held compressed bytes. */
  readMonth(month: string): readonly StoredLedgerRow<Row>[];
}>;

/**
 * Verifies the whole file exactly as `readStoredLedgerFile` does, keeping no row, then holds only its compressed bytes
 * and which row groups hold which month. At most one row group's decoded cells are alive beside the rows returned.
 */
export async function openStoredLedgerFile<Row extends object>(
  input: ReadStoredLedgerFileInput<Row>,
): Promise<OpenedStoredLedgerFile<Row>> {
  const groupsOfMonth = new Map<string, Set<number>>();
  const { facts, content, context } = await verifyStoredLedgerFile(input, ({ identity }, group) => {
    const month = identity.covers.slice(0, 7);
    groupsOfMonth.set(month, (groupsOfMonth.get(month) ?? new Set<number>()).add(group));
  }, createGarbagePacer());

  return {
    ...facts,
    readMonth(month) {
      const asked = MonthStampSchema.parse(month);
      const rows: StoredLedgerRow<Row>[] = [];
      const groups = [...groupsOfMonth.get(asked) ?? []];
      for (const [position, group] of groups.entries()) {
        for (const batch of batchesOf(decodeStoredRowGroup(content, group))) {
          for (const cells of decodeStoredColumns(batch).rows) {
            const admitted = admitStoredLedgerRow(cells, context);
            if (!admitted.ok) throw new Error(`a row the file's own verification admitted was refused: ${admitted.reason}`);
            if (admitted.identity.covers.startsWith(asked)) rows.push({ identity: admitted.identity, row: admitted.row });
          }
        }
        if (position < groups.length - 1) collectGarbage();
      }
      return rows;
    },
  };
}
