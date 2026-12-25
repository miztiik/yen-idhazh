/** What does a re-opened month change in its files, its index entry and the notes? */
import type { ChangeSet } from "./declare-change-set";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import type { LedgerRecord } from "./declare-ledger-record";
import type { PeriodEntry } from "./declare-period-entries";
import type { FileListing } from "./list-task-files";
import type { LedgerFolders } from "./name-ledger-folders";
import { rawDayFolderOf } from "./name-raw-day-folder";
import type { PackedResult } from "./pack-period";
import { setAsideMember } from "./set-aside-member";
import type { LateDay } from "./take-late-raw-days";

export type ReopenOutcome = Readonly<{
  repoRoot: string;
  listing: FileListing;
  folders: LedgerFolders;
  record: LedgerRecord;
  changes: ChangeSet;
  month: string;
  /** The month's entry as the pass held it before this re-open. */
  entry: PeriodEntry;
  late: readonly LateDay[];
  /** The late files the writer could not read. */
  unreadable: readonly string[];
  // Null when no late file was left to settle, so the month file stays as it is.
  result: PackedResult | null;
}>;

/** A late day that now has a record leaves the month's lost days. A stop at the ceiling when late files wait. */
export async function mapReopenedMonth(outcome: ReopenOutcome): Promise<readonly Stop[]> {
  const { repoRoot, listing, folders, record, changes, month, entry, unreadable, result } = outcome;
  const late = outcome.late.map(each => ({
    ...each,
    moved: [...each.strays, ...unreadable.filter(path => path.startsWith(`${rawDayFolderOf(folders, each.day)}/`))],
  }));
  for (const path of late.flatMap(each => each.moved)) await setAsideMember({ repoRoot, folders, changes, path });
  const setAside = entry.set_aside + late.reduce((count, each) => count + each.moved.length, 0);
  if (result === null) {
    record.put("monthly", { ...entry, set_aside: setAside });
  } else {
    changes.look(result.input_files.map(file => file.path));
    const answered = new Set(result.input_files.filter(file => file.tier === "raw").map(file => file.covers));
    const kept = { covers: month, lost_days: entry.lost_days.filter(day => !answered.has(day)), set_aside: setAside };
    if (result.status === "written") {
      changes.write(result.target_path, { staged: result.output_path });
      record.put("monthly", {
        ...kept, rows: result.row_count, bytes: result.target_bytes, file_sha256: result.target_file_sha256, state: "packed",
      });
    } else {
      record.put("monthly", { ...kept, rows: 0, bytes: 0, state: "empty" });
    }
    for (const path of result.delete_paths) changes.delete(path, listing.sizeOf(path));
    changes.note({ note: "reopened-month", subject: month });
  }
  record.markIndex("monthly");
  for (const { day, moved, carried } of late) {
    if (moved.length > 0) changes.note({ note: "set-aside", subject: day });
    if (carried) changes.note({ note: "carried-over", subject: day });
  }
  return late.some(each => each.carried) ? [stopAtCeiling(month)] : [];
}
