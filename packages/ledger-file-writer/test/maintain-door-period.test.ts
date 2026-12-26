/** Does one door ledger period pack to the right rows and name exactly the files it may delete? */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tableFromIPC } from "apache-arrow";
import { readMetadata, readParquet } from "parquet-wasm/esm";
import {
  SeenRowContract, TASK_PERFORMANCE_VERSION, TaskPerformanceRowSchema, VisualPruneRowContract,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import {
  appendIdentityColumns, describeObjectSchema, initializeParquetWasm, LEDGER_DECLARATIONS, maintainLedgerPeriod,
  readStoredLedgerFile,
} from "../src";
import type { PeriodMaintenanceResult } from "../src";
import {
  COMPACTION, exists, installMaintained, PINNED_MS, registryOf, scratchRepository, SETTINGS, writeRaw, writerOf,
} from "./maintain-period-fixtures";
import type { Scratch } from "./maintain-period-fixtures";
import { identityCellsOf, writeStoredFile } from "./write-stored-ledger-file";

// A pack compiles the wasm engine and reads what it wrote back; a saturated host needs more than the package's 30 s.
setDefaultTimeout(120_000);

const PRUNES = LEDGER_DECLARATIONS["visual-prunes"];
const SEENS = LEDGER_DECLARATIONS.seen;
const PRUNE_REGISTRY = registryOf("visual-prunes");
const SEEN_REGISTRY = registryOf("seen");
const DAY = "2026-12-01";
const NEXT_DAY = "2026-12-02";

const scratches: Scratch[] = [];
afterEach(async () => { await Promise.all(scratches.splice(0).map(scratch => scratch.dispose())); });
async function repository(): Promise<Scratch> {
  const made = await scratchRepository();
  scratches.push(made);
  return made;
}

function prune(date: string, run: string, extra: Record<string, unknown> = {}) {
  return VisualPruneRowContract.schema.parse({
    date, run_id: run, policy_months: 3, max_deletes_per_run: 10, dry_run: false, cutoff_date: "2026-09-01",
    window_start: null, window_end: null, candidates_found: 2, deleted: 2, skipped_by_fuse: 0, fuse_tripped: false,
    bytes_reclaimed: 100, oldest_kept: null, payload_bytes_before: 300, payload_bytes_after: 200, ...extra,
  });
}
type Prune = ReturnType<typeof prune>;
const rawPrunes = (s: Scratch, covers: string, rows: Prune[], run: string, attempt = 1, shard = 0, at?: number) =>
  writeRaw({
    root: s.root, ledger: "visual-prunes", registry: PRUNE_REGISTRY, contract: VisualPruneRowContract, rows, covers,
    writer: writerOf(run, attempt, shard), ...(at === undefined ? {} : { writtenAtMs: at }),
  });

function maintain(
  s: Scratch, period: "daily" | "monthly" | "yearly", covers: string,
  sources: { raw?: readonly string[]; compact?: readonly string[] }, extra: Record<string, unknown> = {},
): Promise<PeriodMaintenanceResult> {
  return maintainLedgerPeriod({
    root: s.root, declaration: PRUNES, registry: PRUNE_REGISTRY, settings: SETTINGS, period, covers,
    sources: { raw: sources.raw ?? [], compact: sources.compact ?? [] }, maxRawFiles: 100, writer: COMPACTION,
    stagingRoot: s.staging, nowMs: PINNED_MS, ...extra,
  });
}
function written(result: PeriodMaintenanceResult) {
  if (result.status !== "written") throw new Error(`expected a written answer, got ${result.status}`);
  return result;
}
const readStaged = (s: Scratch, result: PeriodMaintenanceResult) => readStoredLedgerFile({
  root: join(s.root, s.staging, "state"), path: written(result).target_path.slice("state/".length),
  registration: PRUNE_REGISTRY, admission: PRUNES.admission,
});
const runsOf = (file: Awaited<ReturnType<typeof readStaged>>) => file.rows.map(({ row }) => row.run_id);
const sorted = (paths: readonly string[]) => [...paths].sort();
async function refusalOf(result: Promise<PeriodMaintenanceResult>) {
  const answer = await result;
  if (answer.status !== "refused") throw new Error(`expected a refusal, got ${answer.status}`);
  return answer;
}

describe("a day, from its raw files", () => {
  test("settles a re-run over its first attempt and names exactly the files it absorbed", async () => {
    const s = await repository();
    const run = "2026-12-01-1", other = "2026-12-01-2";
    const first = await rawPrunes(s, DAY, [prune(DAY, run)], run, 1, 0, PINNED_MS - 3000);
    const rerun = await rawPrunes(s, DAY, [prune(DAY, run, {
      candidates_found: 5, deleted: 5, bytes_reclaimed: 250, payload_bytes_before: 450,
    })], run, 2, 0, PINNED_MS - 2000);
    const second = await rawPrunes(s, DAY, [prune(DAY, other)], other, 1, 0, PINNED_MS - 1000);
    const raw = [...first, ...rerun, ...second];

    const result = written(await maintain(s, "daily", DAY, { raw }));

    expect(result).toMatchObject({
      ledger: "visual-prunes", period: "daily", covers: DAY, row_count: 2, row_groups: 1, built_from: 3,
      expected_target_sha256: null, carried_over: false,
      target_path: "state/compact/visual-prunes/daily/2026/12/01.parquet",
      output_path: `${s.staging}/state/compact/visual-prunes/daily/2026/12/01.parquet`,
    });
    expect(sorted(result.delete_paths)).toEqual(sorted(raw));
    expect(result.input_files.map(file => file.path)).toEqual(sorted(raw));
    expect(result.input_files.every(file => file.tier === "raw" && file.period === null && file.covers === DAY)).toBe(true);

    const file = await readStaged(s, result);
    expect(new Set(runsOf(file))).toEqual(new Set([run, other]));
    expect(file.rows.find(({ row }) => row.run_id === run)?.row.candidates_found).toBe(5);
    expect(file.contentSha256).toBe(result.content_sha256);
    expect(file.envelope).toMatchObject({
      tier: "compact", period: "daily", covers: DAY, built_from: 3, written_at_ms: PINNED_MS,
      identity: { producer: COMPACTION.producer },
    });
    // The staged file is the only thing written: the target is where the caller moves it, and no source was touched.
    expect(await exists(join(s.root, ...result.target_path.split("/")))).toBe(false);
    for (const path of raw) expect(await exists(join(s.root, ...path.split("/")))).toBe(true);
  });

  test("reports a cell only a dropped duplicate filled, and keeps the first filed row", async () => {
    const s = await repository();
    const run = "2026-12-01-1";
    const kept = await rawPrunes(s, DAY, [prune(DAY, run)], run, 1, 0, PINNED_MS - 2000);
    const dropped = await rawPrunes(s, DAY, [prune(DAY, run, { oldest_kept: "2026-11-01" })], run, 1, 1, PINNED_MS - 1000);

    const result = written(await maintain(s, "daily", DAY, { raw: [...kept, ...dropped] }));

    expect(result.row_count).toBe(1);
    expect(result.notices.droppedCells).toEqual([{ key: [DAY, run], cell: "oldest_kept" }]);
    expect(result.notices.unreadablePreferences).toEqual([]);
    expect((await readStaged(s, result)).rows[0]!.row.oldest_kept).toBeNull();
  });

  test("takes only the oldest files of a day up to the cap, and leaves the rest for the next pass", async () => {
    const s = await repository();
    const runs = ["2026-12-01-1", "2026-12-01-2", "2026-12-01-3"];
    const raw: string[] = [];
    for (const [index, run] of runs.entries()) {
      raw.push(...await rawPrunes(s, DAY, [prune(DAY, run)], run, 1, 0, PINNED_MS - 3000 + index * 1000));
    }

    const result = written(await maintain(s, "daily", DAY, { raw: [raw[2]!, raw[0]!, raw[1]!] }, { maxRawFiles: 2 }));

    expect(result.carried_over).toBe(true);
    expect(result.built_from).toBe(2);
    expect(sorted(result.delete_paths)).toEqual(sorted([raw[0]!, raw[1]!]));
    expect(runsOf(await readStaged(s, result))).toEqual([runs[0]!, runs[1]!]);
  });

  test("files a row with no date cell under the day of the file that carried it", async () => {
    const s = await repository();
    const run = "2026-12-01-1";
    const seen = (key: string, extra = {}) => SeenRowContract.schema.parse({
      url_key: key.repeat(64), first_seen_at: "2026-12-01T01:00:00Z", first_seen_run: run, ...extra,
    });
    const filed = (rows: ReturnType<typeof seen>[], shard: number, at: number) => writeRaw({
      root: s.root, ledger: "seen", registry: SEEN_REGISTRY, contract: SeenRowContract, rows, covers: DAY,
      writer: writerOf(run, 1, shard), writtenAtMs: at,
    });
    const raw = [
      ...await filed([seen("a"), seen("b")], 0, PINNED_MS - 2000),
      ...await filed([seen("a", { first_seen_at: "2026-12-01T02:00:00Z" })], 1, PINNED_MS - 1000),
    ];

    const result = written(await maintainLedgerPeriod({
      root: s.root, declaration: SEENS, registry: SEEN_REGISTRY, settings: SETTINGS, period: "daily", covers: DAY,
      sources: { raw, compact: [] }, maxRawFiles: 100, writer: COMPACTION, stagingRoot: s.staging, nowMs: PINNED_MS,
    }));

    const file = await readStoredLedgerFile({
      root: join(s.root, s.staging, "state"), path: result.target_path.slice("state/".length),
      registration: SEEN_REGISTRY, admission: SEENS.admission,
    });
    expect(result.row_count).toBe(2);
    expect(file.rows.map(({ row }) => row.url_key)).toEqual(["a".repeat(64), "b".repeat(64)]);
    expect(file.rows.map(({ row }) => row.first_seen_at)).toEqual(["2026-12-01T01:00:00Z", "2026-12-01T01:00:00Z"]);
    expect(file.rows.every(({ identity }) => identity.covers === DAY)).toBe(true);
  });

  test("answers empty, and lets every source go, when the files hold no row", async () => {
    const s = await repository();
    const columns = appendIdentityColumns(describeObjectSchema(VisualPruneRowContract.schema).fields);
    const { path } = await writeStoredFile({
      root: join(s.root, "state"), registration: PRUNE_REGISTRY, covers: DAY, period: null,
      rowSchemaVersion: VisualPruneRowContract.schemaVersion, columns, rows: [], writer: writerOf("2026-12-01-1"),
    });

    const result = await maintain(s, "daily", DAY, { raw: [`state/${path}`] });

    expect(result).toMatchObject({ status: "empty", delete_paths: [`state/${path}`], expected_target_sha256: null });
    expect(await exists(join(s.root, s.staging, "state"))).toBe(false);
    expect(await maintain(s, "daily", DAY, {})).toMatchObject({ status: "empty", delete_paths: [], input_files: [] });
  });
});

describe("a month and a year, from the files below them", () => {
  async function twoDays(s: Scratch) {
    const run = "2026-12-01-1", next = "2026-12-02-1";
    const one = await maintain(s, "daily", DAY, { raw: await rawPrunes(s, DAY, [prune(DAY, run)], run) });
    const two = await maintain(s, "daily", NEXT_DAY, { raw: await rawPrunes(s, NEXT_DAY, [prune(NEXT_DAY, next)], next) });
    await installMaintained(s.root, one);
    await installMaintained(s.root, two);
    return { run, next, one: written(one).target_path, two: written(two).target_path };
  }

  test("joins day files as they are into one row group, and says a coarser file means nothing to do", async () => {
    const s = await repository();
    const { run, next, one, two } = await twoDays(s);

    const month = written(await maintain(s, "monthly", "2026-12", { compact: [two, one] }));

    // A row group per day would make a month file about a third bigger.
    expect(month).toMatchObject({ row_count: 2, row_groups: 1, built_from: 2, expected_target_sha256: null });
    expect(sorted(month.delete_paths)).toEqual(sorted([one, two]));
    const file = await readStaged(s, month);
    expect(runsOf(file)).toEqual([run, next]);
    // Each row keeps the identity its raw file gave it: a compact file never says the compaction filed it.
    expect(file.rows.map(({ identity }) => [identity.covers, identity.run_id])).toEqual([[DAY, run], [NEXT_DAY, next]]);
    expect(file.rowGroups).toBe(1);

    await installMaintained(s.root, month);
    expect(await maintain(s, "daily", DAY, { compact: [month.target_path] }))
      .toMatchObject({ status: "unchanged", reason: "higher-precedence-compact" });
  });

  test("reopens a month: late raw files settle into their own day, the other days stay as they are", async () => {
    const s = await repository();
    const { run, next, one, two } = await twoDays(s);
    const month = written(await maintain(s, "monthly", "2026-12", { compact: [one, two] }));
    await installMaintained(s.root, month);
    const current = await maintain(s, "monthly", "2026-12", { compact: [month.target_path] });
    expect(current).toMatchObject({ status: "unchanged", reason: "already-current" });
    const late = await rawPrunes(s, NEXT_DAY, [prune(NEXT_DAY, next, {
      candidates_found: 9, deleted: 9, bytes_reclaimed: 800, payload_bytes_before: 1000,
    })], next, 2, 0, PINNED_MS - 500);

    const result = written(await maintain(s, "monthly", "2026-12", { compact: [month.target_path], raw: late }));

    expect(result).toMatchObject({ row_count: 2, row_groups: 1, built_from: 2, delete_paths: late });
    expect(result.expected_target_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.input_files.map(file => file.path)).toEqual(sorted([month.target_path, ...late]));
    const file = await readStaged(s, result);
    expect(runsOf(file)).toEqual([run, next]);
    expect(file.rows.map(({ row }) => row.candidates_found)).toEqual([2, 9]);
  });

  test("packs a year as one row group per month, with each group holding only its own month", async () => {
    const s = await repository();
    const months: string[] = [];
    for (const [index, month] of ["2026-01", "2026-02", "2026-03"].entries()) {
      const date = `${month}-05`, run = `${date}-${index + 1}`, other = `${date}-9`;
      const raw = [
        ...await rawPrunes(s, date, [prune(date, run)], run),
        ...await rawPrunes(s, date, [prune(date, other)], other),
      ];
      const packed = written(await maintain(s, "monthly", month, { raw }));
      await installMaintained(s.root, packed);
      months.push(packed.target_path);
    }

    const year = written(await maintain(s, "yearly", "2026", { compact: months }));

    expect(year).toMatchObject({ row_count: 6, row_groups: 3, built_from: 3 });
    expect(sorted(year.delete_paths)).toEqual(sorted(months));
    const bytes = new Uint8Array(await readFile(join(s.root, ...year.output_path.split("/"))));
    await initializeParquetWasm();
    const metadata = readMetadata(bytes);
    expect(metadata.numRowGroups()).toBe(3);
    metadata.free();
    for (const [group, month] of ["2026-01", "2026-02", "2026-03"].entries()) {
      const dates = tableFromIPC(readParquet(bytes, { rowGroups: [group], columns: ["date"] }).intoIPCStream()).toArray();
      expect(dates.map(row => String(row.date).slice(0, 7))).toEqual([month, month]);
    }
  });

  test("refuses a year file over the limit before anything is replaced", async () => {
    const s = await repository();
    const date = "2026-01-05", run = `${date}-1`;
    const packed = written(await maintain(s, "monthly", "2026-01", { raw: await rawPrunes(s, date, [prune(date, run)], run) }));
    await installMaintained(s.root, packed);

    const result = await maintain(s, "yearly", "2026", { compact: [packed.target_path] }, { maxYearFileBytes: 1 });

    expect(result).toMatchObject({ status: "refused", reason: "file-too-large" });
    expect(await exists(join(s.root, packed.target_path))).toBe(true);
    expect(await exists(join(s.root, s.staging, "state", "compact", "visual-prunes", "yearly", "2026", "2026.parquet"))).toBe(false);
  });

  const verifying = { existingTarget: "verify", stagingRoot: ".second-staging" } as const;
  async function standingMonth(s: Scratch, days: readonly string[]) {
    const month = written(await maintain(s, "monthly", "2026-12", { compact: days }));
    // The month file goes in place and its day files stay: what a pass that stopped before deleting them leaves.
    await installMaintained(s.root, { ...month, delete_paths: [] });
    await mkdir(join(s.root, ".second-staging"));
    const target = join(s.root, ...month.target_path.split("/"));
    return { month, target, bytes: await readFile(target) };
  }
  const stagedAgain = (s: Scratch, target: string) => join(s.root, ".second-staging", ...target.split("/"));

  test("verifies a month file no source names, and lets only its day files go", async () => {
    const s = await repository();
    const { one, two } = await twoDays(s);
    const { month, target, bytes } = await standingMonth(s, [one, two]);

    expect(await refusalOf(maintain(s, "monthly", "2026-12", { compact: [one, two] }, { stagingRoot: ".second-staging" })))
      .toMatchObject({ reason: "target-conflict", path: month.target_path });
    const result = await maintain(s, "monthly", "2026-12", { compact: [two, one] }, verifying);

    expect(result).toMatchObject({ status: "verified", carried_over: false, delete_paths: sorted([one, two]) });
    if (result.status !== "verified") throw new Error("the month should verify");
    expect(result.expected_target_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.input_files.map(file => file.path)).toEqual(sorted([month.target_path, one, two]));
    expect(Buffer.compare(await readFile(target), bytes)).toBe(0);
    expect(await exists(stagedAgain(s, month.target_path))).toBe(false);
  });

  test("refuses a month file that holds other rows than its days, and keeps every file", async () => {
    const s = await repository();
    const { one, two } = await twoDays(s);
    const { month, target, bytes } = await standingMonth(s, [one]);

    expect(await refusalOf(maintain(s, "monthly", "2026-12", { compact: [one, two] }, verifying)))
      .toMatchObject({ reason: "target-conflict", path: month.target_path });
    expect(Buffer.compare(await readFile(target), bytes)).toBe(0);
    for (const day of [one, two]) expect(await exists(join(s.root, ...day.split("/")))).toBe(true);
    expect(await exists(stagedAgain(s, month.target_path))).toBe(false);
  });

  test("never deletes a standing month file when the days it is compared with hold no row", async () => {
    const s = await repository();
    const { one, two } = await twoDays(s);
    const { month, target, bytes } = await standingMonth(s, [one, two]);
    const columns = appendIdentityColumns(describeObjectSchema(VisualPruneRowContract.schema).fields);
    const empty = await writeStoredFile({
      root: join(s.root, "state"), registration: PRUNE_REGISTRY, covers: "2026-12-03", period: "daily",
      rowSchemaVersion: VisualPruneRowContract.schemaVersion, columns, rows: [], writer: writerOf("2026-12-03-1"),
    });

    expect(await refusalOf(maintain(s, "monthly", "2026-12", { compact: [`state/${empty.path}`] }, verifying)))
      .toMatchObject({ reason: "target-conflict", path: month.target_path });
    expect(Buffer.compare(await readFile(target), bytes)).toBe(0);
  });

  test("writes a month as usual when verify finds no file at the target", async () => {
    const s = await repository();
    const { one, two } = await twoDays(s);

    const result = await maintain(s, "monthly", "2026-12", { compact: [one, two] }, { existingTarget: "verify" });

    expect(written(result).delete_paths).toEqual(sorted([one, two]));
  });
});

describe("what it leaves alone", () => {
  test("answers unchanged, and writes nothing, when the target is the only source", async () => {
    const s = await repository();
    const run = "2026-12-01-1";
    const first = written(await maintain(s, "daily", DAY, { raw: await rawPrunes(s, DAY, [prune(DAY, run)], run) }));
    await installMaintained(s.root, first);
    const target = join(s.root, ...first.target_path.split("/"));
    const before = await readFile(target);
    await mkdir(join(s.root, ".second-staging"));

    const again = await maintain(s, "daily", DAY, { compact: [first.target_path] }, { stagingRoot: ".second-staging" });

    expect(again).toMatchObject({ status: "unchanged", reason: "already-current" });
    expect(Buffer.compare(await readFile(target), before)).toBe(0);
    expect(await exists(join(s.root, ".second-staging", "state"))).toBe(false);
  });

  test("pins the clock: the same sources give the same content, footer identifiers and counts", async () => {
    const s = await repository();
    const run = "2026-12-01-1";
    const raw = await rawPrunes(s, DAY, [prune(DAY, run)], run);
    const one = written(await maintain(s, "daily", DAY, { raw }));
    const first = await readStaged(s, one);
    const two = written(await maintain(s, "daily", DAY, { raw }));
    const second = await readStaged(s, two);
    expect(two.content_sha256).toBe(one.content_sha256);
    expect([two.row_count, two.row_groups, two.built_from]).toEqual([one.row_count, one.row_groups, one.built_from]);
    expect([second.envelope.file_id, second.envelope.written_at_ms]).toEqual([first.envelope.file_id, PINNED_MS]);
  });
});

describe("what it refuses, by name, without changing a file", () => {
  async function oneRaw(s: Scratch) {
    const run = "2026-12-01-1";
    const [raw] = await rawPrunes(s, DAY, [prune(DAY, run)], run);
    return raw!;
  }

  test("a named file that is gone, is not a ledger file, or cannot be read", async () => {
    const s = await repository();
    const raw = await oneRaw(s);
    const gone = raw.replace(/[0-9a-f]{8}\.parquet$/, "00000000.parquet");
    expect(await refusalOf(maintain(s, "daily", DAY, { raw: [gone] }))).toMatchObject({ reason: "missing-local-member", path: gone });

    const file = join(s.root, ...raw.split("/"));
    await writeFile(file, "not parquet");
    expect(await refusalOf(maintain(s, "daily", DAY, { raw: [raw] }))).toMatchObject({ reason: "unsupported-member", path: raw });
    await writeFile(file, Buffer.concat([Buffer.from("PAR1"), Buffer.from("garbage"), Buffer.from("PAR1")]));
    expect(await refusalOf(maintain(s, "daily", DAY, { raw: [raw] }))).toMatchObject({ reason: "unreadable-member", path: raw });
  });

  test("a row its contract refuses names that file and no other, and the good file is untouched", async () => {
    const s = await repository();
    const good = await oneRaw(s);
    const columns = appendIdentityColumns(describeObjectSchema(VisualPruneRowContract.schema).fields);
    const writer = writerOf("2026-12-01-2");
    const { path } = await writeStoredFile({
      root: join(s.root, "state"), registration: PRUNE_REGISTRY, covers: DAY, period: null,
      rowSchemaVersion: VisualPruneRowContract.schemaVersion, columns, writer,
      rows: [{ ...identityCellsOf(PRUNE_REGISTRY, DAY, writer), ...prune(DAY, writer.run_id), candidates_found: 1 }],
    });

    const answer = await refusalOf(maintain(s, "daily", DAY, { raw: [good, `state/${path}`] }));

    expect(answer).toMatchObject({ reason: "unreadable-member", path: `state/${path}` });
    expect(await exists(join(s.root, ...good.split("/")))).toBe(true);
    expect(await exists(join(s.root, s.staging, "state"))).toBe(false);
  });

  test("an incomplete raw Task Performance layout is refused before a compact file is staged", async () => {
    const s = await repository();
    const registration = registryOf("task-performance");
    const declaration = LEDGER_DECLARATIONS["task-performance"];
    const writer: WriterIdentity = {
      ...writerOf("2026-12-01-2"), job: null, pipeline_name: "council", task_name: "serve-judge",
    };
    const row = TaskPerformanceRowSchema.parse({
      version: TASK_PERFORMANCE_VERSION, date: DAY, run_id: writer.run_id,
      pipeline_name: writer.pipeline_name, task_name: writer.task_name, shard: 0,
      task_kind: "workflow-task", outcome: "success", elapsed_ms: 1,
    });
    const columns = appendIdentityColumns(
      describeObjectSchema(TaskPerformanceRowSchema).fields
        .filter(({ name }) => name !== "completed_count"),
    );
    const file = await writeStoredFile({
      root: join(s.root, "state"), registration, covers: DAY, period: null,
      rowSchemaVersion: TASK_PERFORMANCE_VERSION, columns, writer,
      rows: [{
        ...identityCellsOf(registration, DAY, writer),
        ...Object.fromEntries(Object.entries(row).filter(([name]) => name !== "completed_count")),
      }],
    });
    const path = `state/${file.path}`;

    const answer = await refusalOf(maintainLedgerPeriod({
      root: s.root, declaration, registry: registration, settings: SETTINGS,
      period: "daily", covers: DAY, sources: { raw: [path], compact: [] },
      maxRawFiles: 100, writer: COMPACTION, stagingRoot: s.staging, nowMs: PINNED_MS,
    }));

    expect(answer).toMatchObject({ reason: "unreadable-member", path });
    expect(await exists(join(s.root, ...path.split("/")))).toBe(true);
    expect(await exists(join(s.root, s.staging, "state"))).toBe(false);
  });

  test("names the caller never meant: another ledger, outside state, outside the period, twice, or unsafe", async () => {
    const s = await repository();
    const raw = await oneRaw(s);
    const refused = (sources: { raw?: string[]; compact?: string[] }, period: "daily" | "monthly" = "daily", covers = DAY) =>
      refusalOf(maintain(s, period, covers, sources));
    expect(await refused({ raw: [raw.replace("visual-prunes", "other-ledger")] })).toMatchObject({ reason: "malformed-member" });
    expect(await refused({ raw: [raw.replace(/^state\//, "")] })).toMatchObject({ reason: "malformed-member" });
    expect(await refused({ raw: [raw] }, "monthly", "2026-11")).toMatchObject({ reason: "malformed-member", path: raw });
    expect(await refused({ raw: [raw, raw] })).toMatchObject({ reason: "malformed-member", path: raw });
    expect(await refused({ raw: ["state/../escape.parquet"] })).toMatchObject({ reason: "malformed-member", path: null });
    expect(await refused({ compact: ["state/compact/visual-prunes/daily/2026/12/01.json"] }))
      .toMatchObject({ reason: "unsupported-member" });
    expect(await refused({ compact: [raw] })).toMatchObject({ reason: "malformed-member" });
  });

  test("a write over the writer's cell limit is its own word, and nothing is written or taken", async () => {
    const s = await repository();
    const raw = await oneRaw(s);

    const answer = await refusalOf(maintain(s, "daily", DAY, { raw: [raw] }, { writeLimits: { maxCells: 1 } }));

    expect(answer).toMatchObject({ reason: "write-too-large", path: null });
    expect(await exists(join(s.root, ...raw.split("/")))).toBe(true);
    expect(await exists(join(s.root, s.staging, "state"))).toBe(false);
  });

  test("a file at the target that nobody named", async () => {
    const s = await repository();
    const raw = await oneRaw(s);
    const target = "state/compact/visual-prunes/daily/2026/12/01.parquet";
    const stranger = join(s.root, ...target.split("/"));
    await mkdir(dirname(stranger), { recursive: true });
    await writeFile(stranger, "a stranger");

    expect(await refusalOf(maintain(s, "daily", DAY, { raw: [raw] }))).toMatchObject({ reason: "target-conflict", path: target });
    expect(await readFile(stranger, "utf8")).toBe("a stranger");
    expect(await exists(join(s.root, s.staging, "state"))).toBe(false);
  });

  test("two compact files that hold the same day", async () => {
    const s = await repository();
    const run = "2026-12-01-1";
    const day = written(await maintain(s, "daily", DAY, { raw: await rawPrunes(s, DAY, [prune(DAY, run)], run) }));
    await installMaintained(s.root, day);
    const month = written(await maintain(s, "monthly", "2026-12", { compact: [day.target_path] }));
    await installMaintained(s.root, month);
    const again = written(await maintain(s, "daily", DAY, { raw: await rawPrunes(s, DAY, [prune(DAY, run)], run, 2) }));
    await installMaintained(s.root, again);

    expect(await refusalOf(maintain(s, "monthly", "2026-12", { compact: [month.target_path, day.target_path] })))
      .toMatchObject({ reason: "overlapping-members", path: day.target_path });
  });
});
