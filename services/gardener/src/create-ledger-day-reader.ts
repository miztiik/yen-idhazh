/** Which current rows does a ledger hold for one UTC day, read from the one source that serves it, one file at a time? */
import { join } from "node:path";
import { compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { StoredLedgerFileRefused, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import type { DoorLedgerDeclaration, LedgerRegistration, StoredLedgerFile, StoredLedgerRow } from "@idhazh/ledger-file-writer";
import { collectDecodedGarbage } from "./collect-decoded-garbage";
import { ManualActionError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import { LEDGER_FILE_FORMATS, STATE_DIRNAME, compactPathOf } from "./name-ledger-folders";
import type { LedgerFolders, LedgerPeriod } from "./name-ledger-folders";
import { rawDayFolderOf } from "./name-raw-day-folder";
import type { LedgerIndexes } from "./read-ledger-indexes";

type StoredRows<Row extends object> = readonly StoredLedgerRow<Row>[];
type Entry = CompactIndex["entries"][number];

// The ledger writer's declaration says which contracts read each row of the ledger's history and which of two rows of
// one key stays. This reader restates none of it: it finds the files that serve a day and hands their rows, oldest
// file first, to that declaration's settlement.

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const entriesByCovers = (index: CompactIndex | null): ReadonlyMap<string, Entry> => (
  new Map((index === null ? [] : compactPeriods(index)).map(entry => [entry.covers, entry] as const))
);

export type LedgerDayReaderInput<Row extends object> = Readonly<{
  repoRoot: string;
  listing: FileListing;
  folders: LedgerFolders;
  registration: LedgerRegistration;
  declaration: Pick<DoorLedgerDeclaration<Row>, "admission" | "settle">;
  indexes: LedgerIndexes;
}>;

export type LedgerDayReader<Row extends object> = Readonly<{
  /** The current rows of one UTC day, settled on their own and in the order the settlement returns them. */
  readDay(day: string): Promise<Row[]>;
  /** Lets go of the compact file the reader holds, so its rows can be collected before anything else is read. */
  release(): void;
}>;

/**
 * A reader of a ledger's days. A day is read from exactly one place: its year's file when the yearly index names
 * the year, else its month's file when the monthly index names the month, else its own day's file when the daily
 * index names it, else the raw files of the day. A month or year file serves only the rows its raw files first
 * filed under the day asked, and the raw files of a day an index names are not read. An entry that names no file - a
 * quiet day, a lost one - serves no rows. Every file it opens was named in `listing` and fetched first.
 *
 * It holds one compact file at a time: the one it read last, kept while the days it serves are asked, so a year file
 * is decoded once however many of its months are folded, and let go of before the next is read. A day is always
 * asked about in order, so one file is held for the longest run of days it serves.
 *
 * A file the index names and the commit does not hold, and any file this build cannot read, is refused by its path and
 * one closed word, and never read as holding nothing: a caller that folds a day into something it keeps for good must
 * not fold less than the ledger holds.
 */
export function createLedgerDayReader<Row extends object>(input: LedgerDayReaderInput<Row>): LedgerDayReader<Row> {
  const { repoRoot, listing, folders, registration, declaration } = input;
  const periods: Readonly<Record<LedgerPeriod, ReadonlyMap<string, Entry>>> = {
    yearly: entriesByCovers(input.indexes.yearly), monthly: entriesByCovers(input.indexes.monthly), daily: entriesByCovers(input.indexes.daily),
  };
  let held: { key: string; rows: StoredRows<Row> } | null = null;

  const settle = (files: readonly StoredRows<Row>[]): Row[] => declaration.settle(files).rows.map(stored => stored.row);

  const read = async (path: string): Promise<StoredLedgerFile<Row>> => {
    try {
      return await readStoredLedgerFile({
        root: join(repoRoot, STATE_DIRNAME), path: path.slice(STATE_DIRNAME.length + 1), registration, admission: declaration.admission,
      });
    } catch (failure) {
      if (!(failure instanceof StoredLedgerFileRefused)) throw failure;
      throw new ManualActionError(`${path} cannot be read (${failure.reason}), so the days it serves have no rows to read`);
    }
  };

  // The rows of the one file a packed entry names, whichever container wrote it.
  const readPacked = async (period: LedgerPeriod, covers: string): Promise<StoredRows<Row>> => {
    const candidates = LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, period, covers, format));
    const path = candidates.find(candidate => listing.holds(candidate));
    if (path === undefined) {
      throw new ManualActionError(`the ${registration.name} ${period} index names ${covers}, and the commit holds no ${candidates[0]}`);
    }
    return (await read(path)).rows;
  };

  const packedOf = async (period: LedgerPeriod, covers: string): Promise<StoredRows<Row>> => {
    const key = `${period}:${covers}`;
    if (held?.key === key) return held.rows;
    release();
    const rows = await readPacked(period, covers);
    held = { key, rows };
    return rows;
  };

  function release(): void {
    if (held === null) return;
    held = null;
    collectDecodedGarbage();
  }

  // The raw files of one day, oldest first: the instant each was written, then its own id.
  const rawFilesOf = async (day: string): Promise<StoredRows<Row>[]> => {
    const files: StoredLedgerFile<Row>[] = [];
    for (const path of listing.filesUnder(rawDayFolderOf(folders, day))) files.push(await read(path));
    files.sort((left, right) => left.envelope.written_at_ms - right.envelope.written_at_ms || compare(left.envelope.file_id, right.envelope.file_id));
    return files.map(file => file.rows);
  };

  return {
    async readDay(day) {
      const served = ([["yearly", day.slice(0, 4)], ["monthly", day.slice(0, 7)], ["daily", day]] as const)
        .find(([period, covers]) => periods[period].has(covers));
      if (served === undefined) return settle(await rawFilesOf(day));
      const [period, covers] = served;
      // An entry that names no file serves no rows, and its day's raw files are not read.
      const rows = periods[period].get(covers)?.state === "packed" ? await packedOf(period, covers) : [];
      return settle([rows.filter(stored => stored.identity.covers === day)]);
    },
    release,
  };
}
