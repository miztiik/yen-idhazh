/** What does a month or year packed from its parts change in the files and in its index entry? */
import type { ChangeSet } from "./declare-change-set";
import type { LedgerRecord } from "./declare-ledger-record";
import type { PeriodEntry } from "./declare-period-entries";
import type { FileListing } from "./list-task-files";
import type { PackedResult } from "./pack-period";

export type CoarseOutcome = Readonly<{
  listing: FileListing;
  record: LedgerRecord;
  changes: ChangeSet;
  period: "monthly" | "yearly";
  covers: string;
  // Null when no part was left to pack.
  result: PackedResult | null;
  lostDays: readonly string[];
  setAside: number;
}>;

export function mapCoarsePeriodResult(outcome: CoarseOutcome): void {
  const { listing, record, changes, period, covers, result, lostDays, setAside } = outcome;
  const kept = { covers, lost_days: [...lostDays], set_aside: setAside };
  let entry: PeriodEntry = { ...kept, rows: 0, bytes: 0, state: "empty" };
  if (result !== null) {
    changes.look(result.input_files.map(file => file.path));
    if (result.status === "written") {
      changes.write(result.target_path, { staged: result.output_path });
      entry = { ...kept, rows: result.row_count, bytes: result.target_bytes, file_sha256: result.target_file_sha256, state: "packed" };
    }
    for (const path of result.delete_paths) changes.delete(path, listing.sizeOf(path));
  }
  record.put(period, entry);
  record.markIndex(period);
}
