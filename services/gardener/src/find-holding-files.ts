/** Which files of one ledger hold a row filed under any of these UTC days, and which compact indexes list them? */
import { readdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { CompactIndex } from "@idhazh/common-contracts";
import {
  CompactIndexError, inspectStoredLedgerFile, newestStampOf, parseCompactIndex, regularLedgerPath, StoredLedgerFileRefused,
} from "@idhazh/ledger-file-writer";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { OperatorUsageRefusal } from "./declare-operator-command";
import { compactIndexPathOf, compactPathOf, LEDGER_PERIODS, STATE_DIRNAME } from "./name-ledger-folders";
import type { LedgerFolders, LedgerPeriod } from "./name-ledger-folders";
import type { PrunableLedger } from "./name-prunable-ledgers";
import { rawDayFolderOf } from "./name-raw-day-folder";
import { nameReadFailure } from "./name-read-failure";

/** One raw or compact file, by its path under the state root, and the days asked about that it covers. */
export type HeldFile = Readonly<{
  path: string;
  // `null` for a raw file: it holds one writer's rows of one day, so a day taken out takes it whole.
  period: LedgerPeriod | null;
  covers: string;
  days: readonly string[];
  bytes: number;
}>;

export type StoredIndex = Readonly<{ path: string; index: CompactIndex; bytes: number }>;

export type HoldingFiles = Readonly<{
  files: readonly HeldFile[];
  indexes: ReadonlyMap<LedgerPeriod, StoredIndex>;
}>;

export type FindHoldingFilesInput = Readonly<{
  stateRoot: string;
  folders: LedgerFolders;
  prunable: PrunableLedger;
  registration: LedgerRegistration;
  days: readonly string[];
  shown: (path: string) => string;
}>;

const underState = (path: string): string => path.slice(STATE_DIRNAME.length + 1);

/** A file's size, or undefined when nothing is there. Anything but a regular file is refused. */
async function fileBytes(
  stateRoot: string, path: string, refuse: () => OperatorUsageRefusal,
): Promise<{ absolute: string; bytes: number } | undefined> {
  try {
    const absolute = await regularLedgerPath(stateRoot, path, "file", refuse);
    return { absolute, bytes: (await stat(absolute)).size };
  } catch (error) {
    if (error instanceof OperatorUsageRefusal || nameReadFailure(error) !== "missing") throw error;
    return undefined;
  }
}

/** The raw files of one day, oldest first. A day with no folder holds nothing. */
async function rawFilesOf(input: FindHoldingFilesInput, day: string): Promise<HeldFile[]> {
  const folder = underState(rawDayFolderOf(input.folders, day));
  let names: string[];
  try {
    names = (await readdir(resolve(input.stateRoot, ...folder.split("/")))).sort();
  } catch (error) {
    if (nameReadFailure(error) !== "missing") throw error;
    return [];
  }
  const held: { file: HeldFile; writtenAt: number; id: string }[] = [];
  for (const name of names) {
    const path = `${folder}/${name}`;
    try {
      const { bytes, envelope } = await inspectStoredLedgerFile({
        root: input.stateRoot, path, registration: input.registration,
        maxSchemaVersion: newestStampOf(input.prunable.declaration.admission),
      });
      held.push({
        file: { path, period: null, covers: day, days: [day], bytes: bytes.byteLength },
        writtenAt: envelope.written_at_ms, id: envelope.file_id,
      });
    } catch (error) {
      if (!(error instanceof StoredLedgerFileRefused)) throw error;
      throw new OperatorUsageRefusal(`${input.shown(path)} cannot be read: ${error.reason}`);
    }
  }
  held.sort((left, right) => left.writtenAt - right.writtenAt || (left.id < right.id ? -1 : 1));
  return held.map(one => one.file);
}

// An index this build cannot read is refused rather than read as absent: a prune that skipped it would leave
// that period's rows behind while it reported the days gone.
async function indexOf(input: FindHoldingFilesInput, period: LedgerPeriod): Promise<StoredIndex | undefined> {
  const path = underState(compactIndexPathOf(input.folders, period));
  const unread = (why: string) => new OperatorUsageRefusal(
    `${input.shown(path)} cannot be read, so which files hold the days is not known and nothing is taken: ${why}`,
  );
  const found = await fileBytes(input.stateRoot, path, () => unread("it is not a regular file"));
  if (found === undefined) return undefined;
  let index: CompactIndex;
  try {
    index = parseCompactIndex(await readFile(found.absolute));
  } catch (error) {
    if (!(error instanceof CompactIndexError)) throw error;
    throw unread(error.message);
  }
  const { ledger } = input.prunable;
  if (index.ledger !== ledger || index.period !== period) {
    throw new OperatorUsageRefusal(
      `${input.shown(path)} describes the ${index.ledger} ${index.period} period, and it sits where the `
      + `${ledger} ${period} index goes`,
    );
  }
  return { path, index, bytes: found.bytes };
}

async function compactFileOf(
  input: FindHoldingFilesInput, period: LedgerPeriod, covers: string, days: readonly string[], indexPath: string,
): Promise<HeldFile> {
  const path = underState(compactPathOf(input.folders, period, covers));
  const notAFile = (where: string) => () => new OperatorUsageRefusal(`${input.shown(where)} is not a regular file`);
  const found = await fileBytes(input.stateRoot, path, notAFile(path));
  if (found !== undefined) return { path, period, covers, days, bytes: found.bytes };
  const json = underState(compactPathOf(input.folders, period, covers, "json"));
  if (await fileBytes(input.stateRoot, json, notAFile(json)) !== undefined) {
    throw new OperatorUsageRefusal(`${input.shown(json)} is not a Parquet file, so this prune cannot rewrite it`);
  }
  throw new OperatorUsageRefusal(
    `${input.shown(indexPath)} names ${covers} and no file holds it, so the rows of ${days.join(", ")} `
    + "cannot be taken out of it",
  );
}

/**
 * Raw files first, then the daily, monthly and yearly files, each kind oldest first. A compact file is named by
 * its index entry and never opened here; a raw file is read only as far as its envelope. A file or an index that
 * cannot be read is refused by name, never passed over. The reads are the named days' raw folders and the three
 * indexes.
 */
export async function findHoldingFiles(input: FindHoldingFilesInput): Promise<HoldingFiles> {
  const days = [...new Set(input.days)].sort();
  const files: HeldFile[] = [];
  for (const day of days) files.push(...await rawFilesOf(input, day));
  const indexes = new Map<LedgerPeriod, StoredIndex>();
  for (const period of LEDGER_PERIODS) {
    const stored = await indexOf(input, period);
    if (stored === undefined) continue;
    indexes.set(period, stored);
    for (const { covers, rows } of stored.index.entries) {
      const covered = days.filter(day => day === covers || day.startsWith(`${covers}-`));
      if (rows === 0 || covered.length === 0) continue;
      files.push(await compactFileOf(input, period, covers, covered, stored.path));
    }
  }
  return { files, indexes };
}
