/** Which named source serves one UTC day, with yearly-to-raw precedence? */
import { createHash } from "node:crypto";
import { readdir, readFile as readFileFromDisk, stat } from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import {
  RAW_DAY_INDEX_VERSION, compactPeriods,
  CompactIndexSchema, DateStampSchema, LedgerNameSchema, RawDayIndexSchema,
} from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { regularPlannerPath } from "./read-planner-day-files";
import type { LedgerRowContract, StoredLedgerRow } from "./ledger-types";
import { readLedgerFile } from "./read-ledger-file";
import type { LedgerRowProjectionContract, ReadLedgerFile } from "./read-parquet";
import { LedgerFileDecodeError, LedgerHistoryReadError } from "./ledger-history-error";

type Period = CompactIndex["period"];
type RawDayDirectory = Readonly<{ root: string; path: string }>;
export type LedgerDay<T extends object> = Readonly<{
  ledger: ReturnType<typeof LedgerNameSchema.parse>;
  day: string; status: "rows" | "empty" | "lost" | "missing";
  tier: "raw" | Period | null;
  rows: readonly StoredLedgerRow<T>[];
  files: readonly ReadLedgerFile<T>[];
  notices: readonly string[];
}>;
export type NamedDayInput<T extends object> = Readonly<{
  ledger: ReturnType<typeof LedgerNameSchema.parse>;
  day: string;
  contract: LedgerRowContract<T> | LedgerRowProjectionContract<T> | LedgerRowContract<T>[];
  indexes?: Readonly<Partial<Record<Period, string>>>;
  rawFiles?: readonly string[];
  rawIndex?: string;
  rawDirectory?: RawDayDirectory;
  fileCache?: Map<string, Promise<ReadLedgerFile<T>>>;
  indexCache?: Map<string, Promise<unknown | undefined>>;
}>;

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
async function readIndex(path: string, cache?: Map<string, Promise<unknown | undefined>>): Promise<unknown | undefined> {
  const existing = cache?.get(path);
  if (existing !== undefined) return existing;
  const pending = readIndexFile(path);
  cache?.set(path, pending);
  return pending;
}
async function readIndexFile(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFileFromDisk(path, "utf8")) as unknown;
  } catch (error) {
    if (missing(error)) return undefined;
    if (error instanceof SyntaxError) throw new LedgerHistoryReadError("Invalid history index JSON", { cause: error });
    throw error;
  }
}
async function readFile<T extends object>(input: NamedDayInput<T>, path: string): Promise<ReadLedgerFile<T>> {
  if (input.fileCache === undefined) return readLedgerFile(path, input.ledger, input.contract);
  let pending = input.fileCache.get(path);
  if (pending === undefined) {
    pending = readLedgerFile(path, input.ledger, input.contract);
    input.fileCache.set(path, pending);
  }
  return pending;
}

async function readRawDirectory(input: RawDayDirectory): Promise<string[]> {
  const directory = await regularPlannerPath(input.root, input.path, "directory");
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.name.endsWith(".parquet") && !entry.name.endsWith(".json")) continue;
    if (!entry.isFile()) {
      const format = entry.name.endsWith(".parquet") ? "Parquet" : "JSON";
      throw new LedgerHistoryReadError(`Raw ledger day contains a nonregular ${format} member`);
    }
    files.push(join(directory, entry.name));
  }
  return files.sort();
}

export async function readLedgerDay<T extends object>(input: NamedDayInput<T>): Promise<LedgerDay<T>> {
  const day = DateStampSchema.parse(input.day);
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw new Error("Requested UTC day is not a calendar date");
  const ledger = LedgerNameSchema.parse(input.ledger);
  const notices: string[] = [];
  const matches: { period: Period; entry: CompactIndex["entries"][number]; indexPath: string }[] = [];
  let expired = false;
  for (const period of ["yearly", "monthly", "daily"] as const) {
    const path = input.indexes?.[period];
    if (path === undefined) continue;
    const value = await readIndex(path, input.indexCache);
    if (value === undefined) {
      notices.push(`index-missing:${period}`);
      continue;
    }
    const index = CompactIndexSchema.parse(value);
    if (index.ledger !== ledger || index.period !== period) throw new LedgerHistoryReadError("Named compact index belongs to another ledger or period");
    if (period === "yearly" && index.expired_through !== null && day.slice(0, 4) <= index.expired_through) expired = true;
    const covers = period === "yearly" ? day.slice(0, 4) : period === "monthly" ? day.slice(0, 7) : day;
    const entry = compactPeriods(index).find(entry => entry.covers === covers);
    if (entry !== undefined) matches.push({ period, entry, indexPath: path });
  }
  const result = (
    status: LedgerDay<T>["status"], tier: LedgerDay<T>["tier"],
    files: readonly ReadLedgerFile<T>[] = [],
  ): LedgerDay<T> => ({
    ledger, day, status, tier, files, notices,
    rows: files.flatMap(file => file.rows.filter(held => held.identity.covers === day)),
  });
  if (expired) {
    notices.push("period-expired");
    return result("missing", "yearly");
  }
  if (matches.length > 1) notices.push(`overlapping-periods:${matches.map(match => match.period).join(",")}`);
  const match = matches[0];
  if (match !== undefined) {
    const { entry, period, indexPath } = match;
    const pieces = entry.covers.split("-");
    const path = join(dirname(dirname(indexPath)), period,
      ...pieces.slice(0, -1), `${pieces[pieces.length - 1]}.parquet`);
    // Year files live in their own year folder, unlike daily and monthly files.
    const parquetPath = period === "yearly" ? join(dirname(dirname(indexPath)), period, entry.covers, `${entry.covers}.parquet`) : path;
    const jsonPath = `${parquetPath.slice(0, -".parquet".length)}.json`;
    let filePath = parquetPath;
    try {
      await stat(parquetPath);
    } catch (error) {
      if (!missing(error)) throw error;
      filePath = jsonPath;
    }
    if (entry.state !== "packed") {
      try {
        await stat(filePath);
      } catch (error) {
        if (!missing(error)) throw error;
        return result(entry.state, period);
      }
      throw new LedgerHistoryReadError("Compact index declares no file but its named file exists");
    }
    if (entry.lost_days.includes(day)) return result("lost", period);
    if (entry.set_aside > 0) notices.push(`files-set-aside:${entry.set_aside}`);
    let file: ReadLedgerFile<T>;
    try {
      file = await readFile(input, filePath);
    } catch (error) {
      if (!missing(error)) throw error;
      notices.push(`file-missing:${period}:${entry.covers}`);
      return result("missing", period);
    }
    if (file.envelope.tier !== "compact" || file.envelope.period !== period || file.envelope.covers !== entry.covers) {
      throw new LedgerHistoryReadError("Indexed compact file belongs to another period");
    }
    if (file.bytes !== entry.bytes || file.rows.length !== entry.rows) throw new LedgerHistoryReadError("Compact index row count or byte size differs from its file");
    const held = result("rows", period, [file]);
    return { ...held, status: held.rows.length === 0 ? "empty" : "rows" };
  }
  let rawFiles = input.rawFiles;
  let sizes: number[] | null = null;
  if (input.rawDirectory !== undefined) {
    if (rawFiles !== undefined || input.rawIndex !== undefined) throw new Error("Name only one source of raw files");
    try {
      rawFiles = await readRawDirectory(input.rawDirectory);
    } catch (error) {
      if (!missing(error)) throw error;
      notices.push("raw-directory-missing");
      return result("missing", "raw");
    }
  }
  if (input.rawIndex !== undefined) {
    if (rawFiles !== undefined) throw new Error("Name raw files or a raw index, not both");
    const value = await readIndex(input.rawIndex, input.indexCache);
    if (value === undefined) {
      notices.push("raw-index-missing");
      return result("missing", "raw");
    }
    const index = RawDayIndexSchema.parse(value);
    if (index.version > RAW_DAY_INDEX_VERSION) throw new LedgerHistoryReadError("Raw index schema is newer than the declared reader");
    if (index.ledger !== ledger || index.date !== day) throw new LedgerHistoryReadError("Raw index belongs to another ledger or day");
    const digest = createHash("sha256").update(index.files.join("\n"), "utf8").digest("hex");
    if (digest !== index.content_sha256) throw new LedgerHistoryReadError("Raw index filename digest differs from its list");
    rawFiles = index.files.map(name => join(dirname(input.rawIndex!), name));
    sizes = index.bytes;
  }
  if (rawFiles === undefined) return result("missing", null);
  if (new Set(rawFiles).size !== rawFiles.length) throw new LedgerHistoryReadError("Raw input names a file twice");
  const files: ReadLedgerFile<T>[] = [];
  for (const [index, path] of rawFiles.entries()) {
    let file: ReadLedgerFile<T>;
    try {
      file = await readFile(input, path);
    } catch (error) {
      if (!missing(error)) throw error;
      notices.push(`file-missing:${basename(path)}`);
      return result("missing", "raw");
    }
    if (file.envelope.tier !== "raw" || file.envelope.covers !== day) throw new LedgerFileDecodeError("Raw file belongs to another day or tier");
    if (sizes !== null && sizes[index] !== file.bytes) throw new LedgerHistoryReadError("Raw index byte size differs from its file");
    if (files.some(held => held.envelope.file_id === file.envelope.file_id)) throw new LedgerHistoryReadError("Raw input repeats a file identifier");
    files.push(file);
  }
  files.sort((left, right) => left.envelope.written_at_ms - right.envelope.written_at_ms
    || (left.envelope.file_id < right.envelope.file_id ? -1 : left.envelope.file_id > right.envelope.file_id ? 1 : 0));
  return result(files.some(file => file.rows.length > 0) ? "rows" : "empty", "raw", files);
}
