/** Which of a ledger's three indexes does a compaction pass write, and what does each one hold? */
import type { CompactIndex } from "@idhazh/common-contracts";
import { serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { buildCompactIndex } from "./build-compact-index";
import type { ChangeSet } from "./declare-change-set";
import type { LedgerRecord } from "./declare-ledger-record";
import { compactIndexPathOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";

/**
 * Add each index the record asks for after the writes already decided, yearly first. A pass calls this once, after
 * its last step, so every data file is placed before an index names it.
 */
export function addIndexWrites(
  input: { changes: ChangeSet; record: LedgerRecord; folders: LedgerFolders; ledger: CompactIndex["ledger"] },
): void {
  const { changes, record, folders, ledger } = input;
  const entries = record.entriesNow();
  for (const period of record.indexesToWrite()) {
    const index = buildCompactIndex({
      ledger,
      period,
      entries: [...entries[period].values()].sort((left, right) => (left.covers < right.covers ? -1 : 1)),
      expiredThrough: period === "yearly" ? record.expiredThrough : null,
    });
    changes.write(compactIndexPathOf(folders, period), { bytes: serializeCompactIndex(index) });
  }
}
