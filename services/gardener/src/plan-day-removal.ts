/** Which files go, which are rebuilt and which index entries change when a pass takes up to `ceiling` held days? */
import { resolve } from "node:path";
import type { CompactIndex, WriterIdentity } from "@idhazh/common-contracts";
import {
  CompactLedgerWriteError, MaintenanceRefusal, rebuildWithoutDays, serializeCompactIndex, StoredLedgerFileRefused,
} from "@idhazh/ledger-file-writer";
import { OperatorUsageRefusal } from "./declare-operator-command";
import type { HeldFile, HoldingFiles } from "./find-holding-files";
import type { LedgerPeriod } from "./name-ledger-folders";
import type { PrunableLedger } from "./name-prunable-ledgers";
import type { LedgerDoor } from "./read-ledger-door";

/** One file a pass deletes (`content` null) or writes: an index built here, or a rebuilt file staged on disk. */
export type DayRemovalChange = Readonly<{
  // Relative to the state root, POSIX.
  path: string;
  content: Uint8Array | Readonly<{ staged: string }> | null;
  // A deleted file's size, or what a written file shrank by.
  freed: number;
}>;

export type DayRemovalPlan = Readonly<{
  // How many days of the range the ledger's files hold, before the ceiling.
  heldDays: number;
  // The first of them the ceiling left for another pass, or null when this one takes every one.
  resumeFrom: string | null;
  // In the order a live pass makes them.
  changes: readonly DayRemovalChange[];
}>;

export type PlanDayRemovalInput = Readonly<{
  stateRoot: string;
  // Where the rebuilt files are built; the caller empties it.
  stagingRoot: string;
  holding: HoldingFiles;
  ceiling: number;
  prunable: PrunableLedger;
  door: LedgerDoor;
  writer: WriterIdentity;
  shown: (path: string) => string;
}>;

type Entry = CompactIndex["entries"][number];

const shrunk = (before: number, after: number): number => Math.max(0, before - after);

async function rebuild(input: PlanDayRemovalInput, file: HeldFile, days: ReadonlySet<string>) {
  try {
    return await rebuildWithoutDays({
      root: input.stateRoot, path: file.path, declaration: input.prunable.declaration, registry: input.door.registryEntry,
      settings: input.door.ledgerSettings, days, writer: input.writer, outputRoot: input.stagingRoot,
    });
  } catch (error) {
    if (!(error instanceof StoredLedgerFileRefused || error instanceof CompactLedgerWriteError
      || error instanceof MaintenanceRefusal)) throw error;
    throw new OperatorUsageRefusal(`${input.shown(file.path)} cannot be rebuilt, so nothing was changed: ${error.reason}`);
  }
}

/**
 * The raw files of the days taken are deleted first, so a day a stopped pass has not finished still has a row in a
 * compact file, or its index still says so, and the same command takes it again. Then each compact file holding a taken
 * day is rebuilt once, and then each index naming a rebuilt file is written, that file's entry carrying its new rows,
 * bytes and digest and every other field as it was. Every file is rebuilt here, so a dry run reports the sizes a live
 * pass would write, and a file that cannot be rebuilt is refused before anything changes.
 */
export async function planDayRemoval(input: PlanDayRemovalInput): Promise<DayRemovalPlan> {
  const { holding, ceiling } = input;
  const held = [...new Set(holding.files.flatMap(file => file.days))].sort();
  const taken = new Set(held.slice(0, ceiling));
  const changes: DayRemovalChange[] = holding.files
    .filter(file => file.period === null && taken.has(file.covers))
    .map(file => ({ path: file.path, content: null, freed: file.bytes }));
  const updated = new Map<LedgerPeriod, Map<string, Pick<Entry, "rows" | "bytes" | "file_sha256">>>();
  for (const file of holding.files) {
    if (file.period === null) continue;
    const days = new Set(file.days.filter(day => taken.has(day)));
    if (days.size === 0) continue;
    const written = await rebuild(input, file, days);
    changes.push({
      path: file.path, content: { staged: resolve(input.stagingRoot, ...file.path.split("/")) },
      freed: shrunk(file.bytes, written.bytes),
    });
    const entries = updated.get(file.period) ?? new Map<string, Pick<Entry, "rows" | "bytes" | "file_sha256">>();
    entries.set(file.covers, { rows: written.file.row_count, bytes: written.bytes, file_sha256: written.file_sha256 });
    updated.set(file.period, entries);
  }
  for (const [period, entries] of updated) {
    const stored = holding.indexes.get(period)!;
    const data = serializeCompactIndex({
      ...stored.index, entries: stored.index.entries.map(entry => ({ ...entry, ...entries.get(entry.covers) })),
    });
    changes.push({ path: stored.path, content: data, freed: shrunk(stored.bytes, data.byteLength) });
  }
  return { heldDays: held.length, resumeFrom: held[ceiling] ?? null, changes };
}
