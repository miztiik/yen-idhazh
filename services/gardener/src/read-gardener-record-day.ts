/** Which current rows does the Gardener's record hold for one UTC day, read from the one source that serves it? */
import { join } from "node:path";
import { compactPeriods } from "@idhazh/common-contracts";
import type { CollectionPruneRow, CompactIndex } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, StoredLedgerFileRefused, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import type { StoredLedgerFile, StoredLedgerRow } from "@idhazh/ledger-file-writer";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { GardenerRecord } from "./declare-gardener-record";
import type { FileListing } from "./list-task-files";
import {
  LEDGER_FILE_FORMATS, STATE_DIRNAME, compactPathOf, rawRootOf,
} from "./name-ledger-folders";
import type { LedgerPeriod } from "./name-ledger-folders";
import type { RecordIndexes } from "./read-gardener-record-indexes";

type StoredRows = readonly StoredLedgerRow<CollectionPruneRow>[];
type Entry = CompactIndex["entries"][number];

// The ledger writer's declaration of the record says which contract reads each row and which of two rows of one key
// stays. This reader restates none of it: it hands the files of a day, oldest first, to that settlement. The
// notices the settlement also returns, of a cell only a dropped row filled, are not reported: no Gardener event
// carries them.
const { admission, settle } = LEDGER_DECLARATIONS.gardener;
const settledRowsOf = (files: readonly StoredRows[]): CollectionPruneRow[] => settle(files).rows.map(held => held.row);

/** Where one day's raw files sit: `state/raw/<record>/YYYY/MM/DD`. */
export function rawDayFolderOf(record: GardenerRecord, day: string): string {
  return `${rawRootOf(record.folders)}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`;
}

const entriesByCovers = (index: CompactIndex | null): ReadonlyMap<string, Entry> => (
  new Map((index === null ? [] : compactPeriods(index)).map(entry => [entry.covers, entry] as const))
);

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/**
 * A reader of the record's days. A day is read from exactly one place: its year's file when the yearly index names
 * the year, else its month's file when the monthly index names the month, else its own day's file when the daily
 * index names it, else the raw files of the day. A month or year file serves only the rows its raw files first
 * filed under the day asked. Every file it opens was named in `listing` and fetched first, and a file this build
 * cannot read is said once as skipped and read as holding nothing, so one damaged file costs its own days and never
 * the task. Each day is settled on its own.
 */
export function createGardenerRecordReader(
  input: { repoRoot: string; listing: FileListing; record: GardenerRecord; indexes: RecordIndexes; emit: EmitGardenerEvent },
): (day: string) => Promise<CollectionPruneRow[]> {
  const { repoRoot, listing, record, emit } = input;
  const periods: Readonly<Record<LedgerPeriod, ReadonlyMap<string, Entry>>> = {
    yearly: entriesByCovers(input.indexes.yearly), monthly: entriesByCovers(input.indexes.monthly), daily: entriesByCovers(input.indexes.daily),
  };
  const packedRows = new Map<string, Promise<StoredRows>>();

  const readOrSkip = async (path: string): Promise<StoredLedgerFile<CollectionPruneRow> | null> => {
    try {
      return await readStoredLedgerFile({
        root: join(repoRoot, STATE_DIRNAME), path: path.slice(STATE_DIRNAME.length + 1), registration: record.registration, admission,
      });
    } catch (failure) {
      if (!(failure instanceof StoredLedgerFileRefused)) throw failure;
      emit("RawFileSkipped", { severity: "warning", path });
      return null;
    }
  };

  // The rows of the one file a packed entry names, whichever container wrote it, or none when it is not there.
  const readPacked = async (period: LedgerPeriod, covers: string): Promise<StoredRows> => {
    const candidates = LEDGER_FILE_FORMATS.map(format => compactPathOf(record.folders, period, covers, format));
    const held = candidates.find(path => listing.holds(path));
    if (held === undefined) {
      emit("RawFileSkipped", { severity: "warning", path: candidates[0] ?? "" });
      return [];
    }
    return (await readOrSkip(held))?.rows ?? [];
  };

  // One period's rows, read once however many of its days are asked.
  const packedOf = (period: LedgerPeriod, covers: string): Promise<StoredRows> => {
    const key = `${period}:${covers}`;
    let pending = packedRows.get(key);
    if (pending === undefined) {
      pending = readPacked(period, covers);
      packedRows.set(key, pending);
    }
    return pending;
  };

  // The raw files of one day, oldest first: the instant each was written, then its own id.
  const rawFilesOf = async (day: string): Promise<StoredRows[]> => {
    const files: StoredLedgerFile<CollectionPruneRow>[] = [];
    for (const path of listing.filesUnder(rawDayFolderOf(record, day))) {
      const file = await readOrSkip(path);
      if (file !== null) files.push(file);
    }
    files.sort((left, right) => left.envelope.written_at_ms - right.envelope.written_at_ms || compare(left.envelope.file_id, right.envelope.file_id));
    return files.map(file => file.rows);
  };

  return async day => {
    const sources = [
      ["yearly", day.slice(0, 4)], ["monthly", day.slice(0, 7)], ["daily", day],
    ] as const;
    const served = sources.find(([period, covers]) => periods[period].has(covers));
    if (served === undefined) return settledRowsOf(await rawFilesOf(day));
    const [period, covers] = served;
    // An entry that names no file - a quiet day, a lost one - serves no rows, and its day's raw files are not read.
    const rows = periods[period].get(covers)?.state === "packed" ? await packedOf(period, covers) : [];
    return settledRowsOf([rows.filter(held => held.identity.covers === day)]);
  };
}
