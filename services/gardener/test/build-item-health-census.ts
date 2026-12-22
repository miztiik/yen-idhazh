/** Which item-health census do the aggregate's tests build: rows the real ledger writer filed under a checkout, and the files a compaction leaves behind them? */
import { createHash } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ItemHealthRowContract } from "@idhazh/common-contracts";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { createUnitId, persistLedger, serializeCompactIndex } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings, StoredLedgerRow } from "@idhazh/ledger-file-writer";

const REGISTRATION: LedgerRegistration = { name: "item-health", family: "item-health", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["item-health"] };
const SETTINGS: LedgerSettings = { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" };
const GIT_SHA = "b".repeat(40);

export const CENSUS_STAGES = ["plan", "fetch", "extract", "summarize", "publish"] as const;
export type CensusStage = (typeof CENSUS_STAGES)[number];

// How far down the pipeline each terminal stage got, so a row carries the clocks an item that really stopped there
// would have carried and no others, and the failure code each stage really produces: a plan row is a refusal and a
// publish row is the census's one unambiguous success.
const CLOCKS_REACHED = {
  plan: [], fetch: ["fetch_ms"], extract: ["fetch_ms", "extract_ms"],
  summarize: ["fetch_ms", "extract_ms", "summarize_ms"], publish: ["fetch_ms", "extract_ms", "summarize_ms"],
} as const;
const CLOCK_MS = { fetch_ms: 900, extract_ms: 1_400, summarize_ms: 62_000 } as const;
const FAILURE_OF = { plan: "not_attempted", fetch: "http_server_error", extract: "paywalled", summarize: "bad_shape", publish: null } as const;

export type CensusRowInput = Readonly<{ day: string; run?: number; number: number; stage: CensusStage; cells?: Record<string, unknown> }>;

/** One census row, shaped the way the contract's own rules demand, with these cells changed. */
export function censusRow(input: CensusRowInput): ItemHealthRow {
  const { day, run = 1, number, stage } = input;
  const code = FAILURE_OF[stage];
  // A slower item every third one, so a percentile has something to separate.
  const stretch = 1 + (number % 3);
  const reached: readonly string[] = CLOCKS_REACHED[stage];
  const clock = (name: keyof typeof CLOCK_MS): number | null => (reached.includes(name) ? CLOCK_MS[name] * stretch : null);
  return ItemHealthRowContract.schema.parse({
    date: day,
    run_id: `${day}-${run}`,
    item_id: `ai-${String(number).padStart(4, "0")}`,
    url_key: createHash("sha256").update(`${day}-${number}`).digest("hex"),
    canonical_url: `https://example.test/${day}/${number}`,
    vertical: "ai",
    source_id: "example",
    stage,
    outcome: code === null ? "ok" : "failed",
    code,
    fetch_ms: clock("fetch_ms"),
    extract_ms: clock("extract_ms"),
    summarize_ms: clock("summarize_ms"),
    ...input.cells,
  });
}

/** `YYYY-MM` stems, oldest first, ending on the month `today` sits in. */
export function monthsBack(today: string, count: number): string[] {
  const total = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_unused, index) => {
    const month = total - (count - 1 - index);
    return `${String(Math.floor(month / 12)).padStart(4, "0")}-${String((month % 12) + 1).padStart(2, "0")}`;
  });
}

export type CensusWriter = Readonly<{ run?: number; attempt?: number; job?: "assemble" | "work"; shard?: number; producer?: string; writtenAtMs?: number }>;

function writerOf(day: string, writer: CensusWriter) {
  return {
    run_id: `${day}-${writer.run ?? 1}`, attempt: writer.attempt ?? 1, job: writer.job ?? "assemble", pipeline_name: null, task_name: null,
    shard: writer.shard ?? 0, producer: writer.producer ?? "tests.census", git_sha: GIT_SHA,
  } as const;
}

/** File these rows of one day as the ledger door files a writer's raw file. Returns the file's repository-relative path. */
export async function fileCensusDay(root: string, day: string, rows: readonly ItemHealthRow[], writer: CensusWriter = {}): Promise<string> {
  const result = await persistLedger({
    ledger: "item-health", rowContract: ItemHealthRowContract, outputRoot: join(root, "state"), registryEntry: REGISTRATION,
    ledgerSettings: SETTINGS, writerContext: writerOf(day, writer), period: { tier: "raw", covers: day }, rows,
    ...(writer.writtenAtMs === undefined ? {} : { writtenAtMs: writer.writtenAtMs }),
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the census day was not written");
  return `state/${file.path}`;
}

/**
 * Two days of each month, filed through the ledger door: one row for each terminal stage, and the second run of the
 * same day filing one more publish row under a key of its own, so the fold meets two rows of one item as the
 * committed ledger carries them. Returns every row filed and every file it went in, repository-relative.
 */
export async function fileCensusHistory(root: string, months: readonly string[]): Promise<{ rows: ItemHealthRow[]; files: string[] }> {
  const filed: ItemHealthRow[] = [];
  const files: string[] = [];
  for (const [index, month] of months.entries()) {
    for (const dayOfMonth of [4, 17]) {
      const day = `${month}-${String(dayOfMonth).padStart(2, "0")}`;
      const rows = [
        ...CENSUS_STAGES.map((stage, position) => censusRow({ day, number: index * 100 + position, stage })),
        censusRow({ day, run: 2, number: index * 100 + 50, stage: "publish" }),
      ];
      files.push(await fileCensusDay(root, day, rows));
      filed.push(...rows);
    }
  }
  return { rows: filed, files };
}

/** One row as a compaction stores it: beside the identity of the writer that first filed it. */
export function storedCensusRow(row: ItemHealthRow, writer: CensusWriter = {}): StoredLedgerRow<ItemHealthRow> {
  const filed = writerOf(row.date, writer);
  return {
    identity: {
      ledger: "item-health", covers: row.date, run_id: row.run_id, attempt: filed.attempt, job: filed.job, pipeline_name: null, task_name: null,
      shard: filed.shard,
      unit_id: createUnitId({
        ledger: "item-health", covers: row.date, runId: filed.run_id, job: filed.job, pipelineName: null, taskName: null, shard: filed.shard,
        producer: filed.producer,
      }),
    },
    row,
  };
}

export type PackedCensus = Readonly<{ period: "daily" | "monthly" | "yearly"; covers: string; rows: readonly StoredLedgerRow<ItemHealthRow>[] }>;

// The writer a compaction files under: one run of the gardener's own job, as the compaction names itself.
const COMPACTION_WRITER = {
  run_id: "2026-10-04-1", attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0, producer: "gardener.compaction", git_sha: GIT_SHA,
} as const;

/** Pack rows into one compact file the way a compaction does. Returns its repository-relative path and what its index entry says of it. */
export async function packCensus(root: string, packed: PackedCensus): Promise<{ path: string; entry: IndexedFile }> {
  const result = await persistLedger({
    ledger: "item-health", rowContract: ItemHealthRowContract, outputRoot: join(root, "state"), registryEntry: REGISTRATION,
    ledgerSettings: SETTINGS, writerContext: COMPACTION_WRITER,
    period: { tier: "compact", period: packed.period, covers: packed.covers, builtFrom: packed.rows.length }, rows: packed.rows,
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the period was not packed");
  const path = `state/${file.path}`;
  return { path, entry: { covers: packed.covers, rows: file.row_count, bytes: (await stat(join(root, ...path.split("/")))).size } };
}

export type IndexedFile = Readonly<{ covers: string; rows: number; bytes: number }>;
export type IndexCoverage = Readonly<{ covers: string; state: "empty" | "lost"; lost_days?: readonly string[] }>;

/** One period's compact index: these packed files, and these periods recorded as empty or lost. */
export async function writeCensusIndex(
  root: string, period: "daily" | "monthly" | "yearly", entries: readonly IndexedFile[], coverage: readonly IndexCoverage[] = [],
): Promise<string> {
  const path = `state/compact/item-health/index/${period}.json`;
  await mkdir(join(root, "state", "compact", "item-health", "index"), { recursive: true });
  await writeFile(join(root, ...path.split("/")), serializeCompactIndex({
    version: "2026-11-25", ledger: "item-health", period,
    entries: entries.map(entry => ({ ...entry, state: "packed" as const })),
    coverage: coverage.map(record => ({ covers: record.covers, state: record.state, lost_days: [...(record.lost_days ?? [])] })),
    expired_through: null,
  }));
  return path;
}

/** Rows, failures and total milliseconds of each (date, stage), computed straight from rows so an oracle cannot agree with the code it checks. */
export function totalsOf(rows: readonly ItemHealthRow[]): Map<string, readonly [items: number, failed: number, elapsed: number]> {
  const totals = new Map<string, [number, number, number]>();
  for (const row of rows) {
    const key = `${row.date} ${row.stage}`;
    const held = totals.get(key) ?? [0, 0, 0];
    totals.set(key, [held[0] + 1, held[1] + (row.outcome === "ok" ? 0 : 1), held[2] + (row.fetch_ms ?? 0) + (row.extract_ms ?? 0) + (row.summarize_ms ?? 0)]);
  }
  return totals;
}
