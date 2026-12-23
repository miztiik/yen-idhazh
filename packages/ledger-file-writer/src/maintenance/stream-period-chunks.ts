/** Which chunks does a period's file hold, one row group each, built one at a time from the files named for it? */
import type { DoorLedgerDeclaration, PackedFileFacts } from "../ledger-declaration";
import type { StoredLedgerRow } from "../ledger-types";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { createGarbagePacer } from "../parquet/pace-garbage-collection";
import type { StoredLedgerFile } from "../read-stored-ledger-file";
import { SettleRefused } from "../settle/settle-refused";
import type { DroppedCellNotice, UnreadablePreferenceNotice } from "../settle/settled-rows";
import type { CompactChunk } from "../write-compact-ledger-file";
import type { NamedCompactSource, NamedRawSource } from "./name-period-sources";
import type { CompactPeriodName, PeriodNotices } from "./period-maintenance-result";
import { readNamedFile } from "./read-named-file";
import type { NamedFileReader } from "./read-named-file";

export type PeriodSources = Readonly<{
  period: CompactPeriodName;
  /** The file at the target, when the caller named one: its rows are where every day it holds starts. */
  base: NamedCompactSource | undefined;
  /** Compact files finer than the target, each inside the period, each holding days nobody else holds. */
  parts: readonly NamedCompactSource[];
  /** The raw files taken, by day, in the order settling ranks them. */
  raw: ReadonlyMap<string, readonly NamedRawSource[]>;
}>;

export type PeriodChunks<Row extends object> = Readonly<{
  /** Chunk labels in file order: the UTC day of a day file, else each UTC month. */
  keys: readonly string[];
  /** Builds each chunk when the writer asks for it and lets the previous one go, so memory is one chunk. */
  stream(): AsyncGenerator<CompactChunk<Row>>;
  notices(): PeriodNotices;
  /** Every file read so far, as its own footer describes it; the rows are not kept. */
  facts(): readonly PackedFileFacts[];
}>;

const push = <Key, Item>(map: Map<Key, Item[]>, key: Key, item: Item): void => {
  const held = map.get(key);
  if (held === undefined) map.set(key, [item]);
  else held.push(item);
};

// A loop, not `push(...rows)`: a spread of a file's rows can pass the engine's argument limit.
function appendAll<Item>(target: Item[], source: readonly Item[]): void {
  for (const item of source) target.push(item);
}

/**
 * One chunk becomes one row group: the day for a day file and each month otherwise. So a month file is one row group,
 * which keeps it small, and a year file has one per month, which the explorer skips by their statistics. Rows of a
 * chunk are ordered by the day they were filed under and then by their place in their file. A day that has raw files
 * taken is settled, from its compact rows first and then the raw files oldest first, as Python settles a day it takes
 * again; every other day is carried verbatim, because a record that repeats on two days is two facts and a packed file
 * already holds one row per record.
 */
export async function openPeriodChunks<Row extends object>(input: Readonly<{
  reader: NamedFileReader<Row>;
  declaration: DoorLedgerDeclaration<Row>;
  sources: PeriodSources;
  /** Called with the step the stream is in, so a failure can name it. */
  onStep: (step: "read-sources" | "settle-rows" | "write-compact") => void;
}>): Promise<PeriodChunks<Row>> {
  const { reader, declaration, sources, onStep } = input;
  const keyOf = (day: string): string => sources.period === "daily" ? day : day.slice(0, 7);
  const firstDayOf = (part: NamedCompactSource): string => part.period === "daily" ? part.covers : `${part.covers}-01`;
  const dropped: DroppedCellNotice[] = [];
  const unreadable: UnreadablePreferenceNotice[] = [];
  const facts: PackedFileFacts[] = [];
  // Decoding a file leaves megabytes of garbage the engine does not weigh, so collections are paced by rows read.
  const pacer = createGarbagePacer();
  const read = async (path: string): Promise<StoredLedgerFile<Row>> => {
    const file = await readNamedFile(reader, path);
    facts.push({ envelope: file.envelope, columns: file.columns, rows: file.rows.length });
    pacer.rowsDone(file.rows.length);
    return file;
  };

  const baseByKey = new Map<string, Map<string, StoredLedgerRow<Row>[]>>();
  if (sources.base !== undefined) {
    onStep("read-sources");
    const file = await read(sources.base.path);
    for (const held of file.rows) {
      const day = held.identity.covers;
      const days = baseByKey.get(keyOf(day)) ?? new Map<string, StoredLedgerRow<Row>[]>();
      baseByKey.set(keyOf(day), days);
      push(days, day, held);
    }
  }
  const partsByKey = new Map<string, NamedCompactSource[]>();
  const byCovers = (left: NamedCompactSource, right: NamedCompactSource) =>
    left.covers < right.covers ? -1 : left.covers > right.covers ? 1 : 0;
  for (const part of [...sources.parts].sort(byCovers)) push(partsByKey, keyOf(firstDayOf(part)), part);
  const rawKeys = new Map<string, string[]>();
  for (const day of [...sources.raw.keys()].sort()) push(rawKeys, keyOf(day), day);
  const keys = [...new Set([...baseByKey.keys(), ...partsByKey.keys(), ...rawKeys.keys()])].sort();

  function settleDay(files: readonly (readonly StoredLedgerRow<Row>[])[]): readonly StoredLedgerRow<Row>[] {
    onStep("settle-rows");
    try {
      const settled = declaration.settle(files, { preserveHistory: true });
      appendAll(dropped, settled.droppedCells);
      appendAll(unreadable, settled.unreadablePreferences);
      return settled.rows;
    } catch (error) {
      if (error instanceof SettleRefused) throw new MaintenanceRefusal("settle-refused", null, error.reason);
      throw error;
    }
  }

  async function buildChunk(key: string): Promise<CompactChunk<Row>> {
    const daysOfKey = new Map<string, (readonly StoredLedgerRow<Row>[])[]>();
    const claimed = new Set<string>();
    for (const [day, rows] of baseByKey.get(key) ?? []) {
      claimed.add(day);
      push(daysOfKey, day, rows);
    }
    // Once a key is in this chunk the base file's copy of it is not needed again, so a year's base shrinks as the stream goes.
    baseByKey.delete(key);
    onStep("read-sources");
    for (const part of partsByKey.get(key) ?? []) {
      const file = await read(part.path);
      const byDay = new Map<string, StoredLedgerRow<Row>[]>();
      for (const held of file.rows) push(byDay, held.identity.covers, held);
      for (const [day, rows] of byDay) {
        if (claimed.has(day)) throw new MaintenanceRefusal("overlapping-members", part.path);
        claimed.add(day);
        push(daysOfKey, day, rows);
      }
    }
    const settledDays = new Set<string>();
    for (const day of rawKeys.get(key) ?? []) {
      for (const raw of sources.raw.get(day) ?? []) {
        const file = await read(raw.path);
        push(daysOfKey, day, file.rows);
        settledDays.add(day);
      }
    }
    const rows: StoredLedgerRow<Row>[] = [];
    for (const day of [...daysOfKey.keys()].sort()) {
      const files = daysOfKey.get(day) ?? [];
      if (settledDays.has(day)) appendAll(rows, settleDay(files));
      else for (const file of files) appendAll(rows, file);
    }
    return { label: key, rows };
  }

  return {
    keys,
    async *stream() {
      for (const key of keys) {
        let chunk: CompactChunk<Row> | undefined = await buildChunk(key);
        onStep("write-compact");
        yield chunk;
        // The writer holds what it needs of the chunk; the rows and the decoded files behind them go before the next read.
        chunk = undefined;
        pacer.chunkDone();
      }
    },
    notices: () => ({ droppedCells: dropped, unreadablePreferences: unreadable }),
    facts: () => facts,
  };
}
