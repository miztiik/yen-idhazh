/** What does one day's finished pack change in its files, its index entry, the daily mark and the notes? */
import type { AdoptedFile } from "./adopt-packed-file";
import type { ChangeSet } from "./declare-change-set";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import type { LedgerRecord } from "./declare-ledger-record";
import type { PeriodEntry } from "./declare-period-entries";
import type { FileListing } from "./list-task-files";
import type { LedgerFolders } from "./name-ledger-folders";
import type { PackedResult } from "./pack-period";
import { setAsideMember } from "./set-aside-member";

export type DayOutcome = Readonly<{
  repoRoot: string;
  listing: FileListing;
  folders: LedgerFolders;
  record: LedgerRecord;
  changes: ChangeSet;
  day: string;
  /** Whether the history skips the day: no entry names it at or below the daily mark. */
  hole: boolean;
  /** The day's entry as the pass held it before this pack. */
  entry: PeriodEntry | undefined;
  adopted: AdoptedFile | null;
  /** Every member moved aside: the strays of its raw folder and the files the writer could not read. */
  unreadable: readonly string[];
  result: PackedResult | null;
  carried: boolean;
}>;

export async function mapPeriodResult(outcome: DayOutcome): Promise<Stop | null> {
  const { repoRoot, listing, folders, record, changes, day, hole, entry, adopted, unreadable, result, carried } = outcome;
  // Read before the mark moves: a day packed from raw files where the mark has passed is a hole filled again.
  const history = record.marks.daily !== null && day <= record.marks.daily;
  for (const path of unreadable) await setAsideMember({ repoRoot, folders, changes, path });
  const setAside = (entry?.set_aside ?? 0) + unreadable.length;
  // A skipped day with nothing to pack or adopt lost its record: it was not a quiet day.
  const lost = hole && result === null && adopted === null;
  const rowlessDay: PeriodEntry = { covers: day, rows: 0, bytes: 0, state: lost ? "lost" : "empty", lost_days: [], set_aside: setAside };
  if (result === null) {
    const kept = adopted?.entry ?? entry;
    record.put("daily", kept === undefined ? rowlessDay : { ...kept, set_aside: setAside });
  } else {
    changes.look(result.input_files.map(file => file.path));
    if (result.status === "written") changes.write(result.target_path, { staged: result.output_path });
    for (const path of result.delete_paths) changes.delete(path, listing.sizeOf(path));
    record.put("daily", result.status === "empty" ? rowlessDay : {
      covers: day, rows: result.row_count, bytes: result.target_bytes, file_sha256: result.target_file_sha256,
      state: "packed", lost_days: [], set_aside: setAside,
    });
  }
  if (unreadable.length > 0) changes.note({ note: "set-aside", subject: day });
  if (lost) changes.note({ note: "recorded-lost", subject: day });
  if (adopted !== null) changes.note({ note: "index-rebuilt", subject: day });
  else if (history && entry === undefined && result?.input_files.some(file => file.tier === "raw")) {
    changes.note({ note: "repacked-from-raw", subject: day });
  }
  record.markIndex("daily");
  record.advance("daily", day);
  if (!carried) return null;
  changes.note({ note: "carried-over", subject: day });
  return stopAtCeiling(day);
}
