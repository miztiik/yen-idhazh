/** What does one planner period's maintained file change in its files, its index entry, the marks and the notes? */
import type { PeriodMaintenanceResult } from "@idhazh/ledger-file-writer";
import type { ChangeSet } from "./declare-change-set";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import type { LedgerRecord } from "./declare-ledger-record";
import type { PeriodEntry } from "./declare-period-entries";
import type { FileListing } from "./list-task-files";
import type { LedgerPeriod } from "./name-ledger-folders";

// The finer periods a coarser one takes in, whose index entries it replaces.
const FINER_PERIODS = { daily: [], monthly: ["daily"], yearly: ["monthly", "daily"] } as const satisfies Record<LedgerPeriod, readonly LedgerPeriod[]>;

export type PlannerOutcome = Readonly<{
  listing: FileListing;
  record: LedgerRecord;
  changes: ChangeSet;
  period: LedgerPeriod;
  covers: string;
  reopened: boolean;
  /** The period's entry as the pass held it before this pack. */
  previous: PeriodEntry | undefined;
  /** The entries the period takes in: a month its days, a year its months. */
  children: readonly PeriodEntry[];
  result: Extract<PeriodMaintenanceResult, { status: "written" | "empty" | "unchanged" }>;
  /** Raw files of an older row version the period read around and left where they are. */
  leftInPlace: number;
}>;

export function mapPlannerResult(outcome: PlannerOutcome): Stop | null {
  const { listing, record, changes, period, covers, reopened, previous, children, result, leftInPlace } = outcome;
  if (result.status === "unchanged") return null;
  changes.look(result.input_files.map(file => file.path));
  // The entry the period already has says all an empty result would.
  if (result.status === "empty" && previous !== undefined) return null;
  if (result.status === "written") {
    changes.write(result.target_path, { staged: result.output_path });
    for (const path of result.delete_paths) changes.delete(path, listing.sizeOf(path));
  }
  // A period packed again keeps what its entry held; a new one takes what its children held, a lost child's span included.
  const lost = previous === undefined
    ? children.flatMap(child => (child.state === "lost" ? [...child.lost_days, child.covers] : child.lost_days))
    : previous.lost_days;
  const written = result.status === "written" ? result : null;
  record.put(period, {
    covers,
    rows: written?.row_count ?? 0,
    bytes: written?.target_bytes ?? 0,
    ...(written === null ? {} : { file_sha256: written.target_file_sha256 }),
    state: written === null ? "empty" : "packed",
    lost_days: [...new Set(lost)].sort(),
    // A day counts the files left in it now; a month or year keeps the count its days held.
    set_aside: period === "daily" ? leftInPlace : previous?.set_aside ?? children.reduce((sum, child) => sum + child.set_aside, 0),
  });
  if (period === "daily" && leftInPlace > 0) changes.note({ note: "set-aside", subject: covers });
  record.markIndex(period);
  for (const finer of FINER_PERIODS[period]) {
    for (const each of record.entriesNow()[finer].keys()) {
      if (each.startsWith(`${covers}-`)) record.forget(finer, each);
    }
    record.markIndex(finer);
  }
  record.advance(period, covers);
  if (reopened) changes.note({ note: "reopened-month", subject: covers });
  if (!result.carried_over) return null;
  changes.note({ note: "carried-over", subject: covers });
  return stopAtCeiling(covers);
}
