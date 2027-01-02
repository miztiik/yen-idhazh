/** What does one compaction wake leave on disk and record, from a first run to each day it will not take whole? */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { CompactIndexSchema, COLLECTION_PRUNE_ROW_VERSION, MaintenanceFailureCodeSchema, MaintenanceStageSchema, PeriodRefusalReasonSchema } from "@idhazh/common-contracts";
import { MAINTENANCE_FAILURE_CODES, MAINTENANCE_STAGES, PERIOD_REFUSALS } from "@idhazh/ledger-file-writer";
import { FileListing } from "../src/list-task-files";
import { compactIndexPathsOf } from "../src/name-ledger-folders";
import { BYTES_PER_MEGABYTE } from "../src/read-download-budget";
import { readShardRecord } from "./build-shard-garden";
import { plantFiles, removeCheckouts } from "./make-checkout";
import { dataOf } from "./record-gardener-events";
import { makeCompactionCheckout as checkout, wakeCompaction as wake } from "./wake-compaction";
import { fileRecord, fileRecordBeforeStoredBytes } from "./write-gardener-record";

const DAY = "2026-09-20";
const DAY_FOLDER = "state/raw/gardener/2026/09/20";
const DAY_FILE = "state/compact/gardener/daily/2026/09/20.parquet";
const OWNS = ["state/raw/gardener", "state/compact/gardener"];
const INDEXES = ["yearly", "monthly", "daily"].map(period => `state/compact/gardener/index/${period}.json`);
const STAGING = "backend/var/gardener/staging/compact-gardener";
// Names a raw file may carry, so a pass takes them for raw files of the day; what they hold is not one.
const FIRST_NAME = "00000000-0000-8000-8000-000000000001";
const SECOND_NAME = "00000000-0000-8000-8000-000000000002";

afterEach(removeCheckouts);

const at = (root: string, path: string): string => join(root, ...path.split("/"));
const present = (root: string, paths: readonly string[]): boolean[] => paths.map(path => existsSync(at(root, path)));
const sizeOf = async (root: string, path: string): Promise<number> => (await readFile(at(root, path))).byteLength;
const sha256Of = async (root: string, path: string): Promise<string> => createHash("sha256").update(await readFile(at(root, path))).digest("hex");
const dailyIndexOf = async (root: string) =>
  CompactIndexSchema.parse(JSON.parse(await readFile(at(root, "state/compact/gardener/index/daily.json"), "utf8")));
const setAsideOf = (path: string): string => path.replace("state/", "state/raw/gardener/set-aside/");

describe("a compaction's day step", () => {
  test("a first wake packs each due day that has rows and marks the rest empty, and the next wake writes nothing", async () => {
    const root = await checkout();
    const first = await fileRecord(root, DAY);
    const second = await fileRecord(root, "2026-09-22");
    const weight = await sizeOf(root, first) + await sizeOf(root, second);
    const dayFiles = [DAY_FILE, "state/compact/gardener/daily/2026/09/22.parquet"];

    const { pass, events } = await wake(root);

    expect(pass.written).toEqual([...dayFiles, ...INDEXES]);
    expect(pass.taken).toEqual([first, second]);
    expect(pass).toMatchObject({
      collection: "gardener", since: null, until: "2026-09-25", ceiling: null, dry_run: false, seen: 4, selected: 2,
      bytes_freed: weight, stopped_because: "exhausted", resume_from: null, fault: null, recovered: [],
    });
    expect(pass.periods).toMatchObject({
      days_packed: [DAY, "2026-09-22"], days_retaken: [], empty_periods: ["2026-09-21", "2026-09-23", "2026-09-24", "2026-09-25"],
      lost_days: [], set_aside_paths: [], daily_mark: "2026-09-25", monthly_mark: null, yearly_mark: null,
    });
    expect(dataOf(events, "gardener_periods_chosen").days).toMatchObject({ start: "oldest-raw-day", first: DAY, last: "2026-09-25" });
    const index = await dailyIndexOf(root);
    expect(index.entries).toEqual(await Promise.all([[DAY, dayFiles[0]!], ["2026-09-22", dayFiles[1]!]].map(async ([covers, path]) => ({
      covers: covers!, rows: 1, bytes: await sizeOf(root, path!), file_sha256: await sha256Of(root, path!),
      state: "packed" as const, lost_days: [], set_aside: 0,
    }))));
    expect(index.coverage.map(day => `${day.covers} ${day.state}`))
      .toEqual(["2026-09-21 empty", "2026-09-23 empty", "2026-09-24 empty", "2026-09-25 empty"]);
    expect(present(root, [first, second, STAGING])).toEqual([false, false, false]);

    const again = await wake(root);
    expect(again.pass).toMatchObject({ written: [], taken: [], seen: 0, stopped_because: "exhausted", idle_outcome: "not-due" });
    expect([pass.stored_bytes, again.pass.stored_bytes]).toEqual(Array(2).fill(await sizeOf(root, dayFiles[0]!) + await sizeOf(root, dayFiles[1]!)));
  });

  test("a dry run reports what a live wake takes and writes, and changes no file", async () => {
    const root = await checkout();
    const raw = await fileRecord(root, DAY);
    const weight = await sizeOf(root, raw);

    const { pass } = await wake(root, { dry_run: true });

    expect(pass).toMatchObject({ dry_run: true, taken: [raw], written: [DAY_FILE, ...INDEXES], bytes_freed: weight, stored_bytes: 0 });
    expect(present(root, [raw, "state/compact", STAGING])).toEqual([true, false, false]);
  });

  test("a dry run records the bytes of the packed files as they stand, a rebuilt index's too, and none it would write", async () => {
    const root = await checkout();
    await fileRecord(root, DAY);
    await wake(root);
    const standing = await sizeOf(root, DAY_FILE);
    await rm(at(root, "state/compact/gardener/index/daily.json"));
    const late = await fileRecord(root, DAY, {}, { run: 2 });

    const { pass } = await wake(root, { dry_run: true });

    expect([pass.taken, pass.stored_bytes]).toEqual([[late], standing]);
  });

  test("a day holding a row filed before stored_bytes packs with that row's stamp kept and the cell empty", async () => {
    const root = await checkout();
    await fileRecordBeforeStoredBytes(root, DAY);
    await fileRecord(root, DAY, { version: COLLECTION_PRUNE_ROW_VERSION, stored_bytes: 4096 }, { run: 2 });

    await wake(root);

    const held = await readShardRecord(root, DAY_FILE);
    expect(Object.fromEntries(held.map(({ row }) => [row.run_id, [row.version, row.stored_bytes]])))
      .toEqual({ [`${DAY}-1`]: ["2026-10-09", null], [`${DAY}-2`]: [COLLECTION_PRUNE_ROW_VERSION, 4096] });
  });

  test("a raw file that lands in a packed day is packed into it on the next wake", async () => {
    const root = await checkout();
    await fileRecord(root, DAY);
    await wake(root);
    const late = await fileRecord(root, DAY, {}, { run: 2 });

    const { pass } = await wake(root);

    expect(pass).toMatchObject({ taken: [late], written: [DAY_FILE, "state/compact/gardener/index/daily.json"], seen: 3, recovered: [] });
    expect(pass.periods).toMatchObject({ days_packed: [], days_retaken: [DAY], daily_mark: "2026-09-25" });
    expect((await dailyIndexOf(root)).entries).toMatchObject([{ covers: DAY, rows: 2, file_sha256: await sha256Of(root, DAY_FILE) }]);
    expect(present(root, [late])).toEqual([false]);
  });

  test("a packed day whose file is gone is refused, and the raw file that would repack it is kept", async () => {
    const root = await checkout();
    await fileRecord(root, DAY);
    await wake(root);
    await rm(at(root, DAY_FILE));
    const late = await fileRecord(root, DAY, {}, { run: 2 });

    const { pass, events } = await wake(root);

    expect(pass).toMatchObject({ taken: [], written: [], stopped_because: "deferred", resume_from: DAY, fault: "packed-file-unreadable" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({
      severity: "warning", period: DAY, fault: "packed-file-unreadable", ledger_fault: "file-missing", reason: null, error: null,
    });
    expect(present(root, [late])).toEqual([true]);
  });

  test("members no pack can read are moved aside with every byte kept, and the readable rows are packed", async () => {
    const root = await checkout();
    const good = await fileRecord(root, DAY);
    const weight = await sizeOf(root, good);
    const broken: Record<string, string> = {
      [`${DAY_FOLDER}/notes.txt`]: "a stray note",
      [`${DAY_FOLDER}/${FIRST_NAME}.parquet`]: "not a ledger file",
      [`${DAY_FOLDER}/${SECOND_NAME}.parquet`]: "PAR1 broken PAR1",
    };
    await plantFiles(root, broken);
    const moved = Object.keys(broken);

    const { pass } = await wake(root);

    expect(pass.written).toEqual([...moved.map(setAsideOf), DAY_FILE, ...INDEXES]);
    expect(pass.taken).toEqual([...moved, good]);
    expect(pass).toMatchObject({ bytes_freed: weight, seen: 5, recovered: [{ note: "set-aside", subject: DAY }], stopped_because: "exhausted" });
    expect(pass.periods?.set_aside_paths).toEqual(moved);
    expect((await dailyIndexOf(root)).entries).toMatchObject([{ covers: DAY, rows: 1, set_aside: 3 }]);
    expect(await Promise.all(moved.map(path => readFile(at(root, setAsideOf(path)), "utf8")))).toEqual(Object.values(broken));
    expect(present(root, moved)).toEqual([false, false, false]);
  });

  test("a ledger that keeps unreadable members for a person is left as it was", async () => {
    const root = await checkout();
    const path = `state/raw/host-fingerprint/2026/09/20/${FIRST_NAME}.parquet`;
    await plantFiles(root, { [path]: "not a ledger file" });

    const { pass, events } = await wake(root, { ledger: "host-fingerprint", owns: ["state/raw/host-fingerprint", "state/compact/host-fingerprint"] });

    // The raw day is the one thing seen: a bad footer is refused before any file of the day is loaded.
    expect(pass).toMatchObject({
      collection: "host-fingerprint", taken: [], written: [], stopped_because: "failed", resume_from: DAY, fault: "manual-action", seen: 1,
      stored_bytes: 0,
    });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({
      severity: "error", ledger: "host-fingerprint", fault: "manual-action", reason: "unsupported-member",
    });
    expect(present(root, [path, "state/compact"])).toEqual([true, false]);
  });

  test("a folder inside a raw day folder is left for a person", async () => {
    const root = await checkout();
    const raw = await fileRecord(root, DAY);
    await plantFiles(root, { [`${DAY_FOLDER}/inner/row.parquet`]: "rows" });

    const { pass, events } = await wake(root);

    expect(pass).toMatchObject({ taken: [], written: [], stopped_because: "failed", resume_from: DAY, fault: "manual-action" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ period: DAY, fault: "manual-action", reason: null });
    expect(present(root, [raw])).toEqual([true]);
  });

  test("a JSON-lines member stops its day rather than being moved aside as broken", async () => {
    const root = await checkout();
    await fileRecord(root, DAY);
    const path = `${DAY_FOLDER}/${FIRST_NAME}.json`;
    await plantFiles(root, { [path]: "{\"ledger\":\"gardener\"}\n" });

    const { pass, events } = await wake(root);

    expect(pass).toMatchObject({ taken: [], written: [], stopped_because: "failed", fault: "raised" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ fault: "raised", reason: "unsupported-member" });
    expect(present(root, [path])).toEqual([true]);
  });

  test("raw files past a day's cap wait, the pass names the day, and the next wake takes them in", async () => {
    const root = await checkout();
    const oldest = await fileRecord(root, DAY, {}, { writtenAtMs: Date.UTC(2026, 8, 20, 1) });
    const newer = await fileRecord(root, DAY, {}, { run: 2, writtenAtMs: Date.UTC(2026, 8, 20, 2) });

    const { pass } = await wake(root, { max_raw_files_per_period: 1 });

    expect(pass).toMatchObject({ taken: [oldest], stopped_because: "ceiling", resume_from: DAY, recovered: [{ note: "carried-over", subject: DAY }] });
    expect(present(root, [newer])).toEqual([true]);

    const next = await wake(root, { max_raw_files_per_period: 1 });
    expect(next.pass).toMatchObject({ taken: [newer], stopped_because: "exhausted" });
    expect((await dailyIndexOf(root)).entries).toMatchObject([{ covers: DAY, rows: 2 }]);
  });

  test("a wake takes at most its cap of days and names the next one", async () => {
    const root = await checkout();
    const taken = await fileRecord(root, DAY);
    const left = await fileRecord(root, "2026-09-22");

    const { pass } = await wake(root, { max_periods_per_run: 2 });

    expect(pass).toMatchObject({ taken: [taken], stopped_because: "ceiling", resume_from: "2026-09-22" });
    expect(pass.periods).toMatchObject({ days_packed: [DAY], empty_periods: ["2026-09-21"], daily_mark: "2026-09-21" });
    expect(present(root, [left])).toEqual([true]);
  });

  test("a day taken again counts against the cap, and one that is refused does not", async () => {
    const root = await checkout();
    const days = [DAY, "2026-09-21", "2026-09-22"];
    for (const day of days) await fileRecord(root, day);
    await wake(root);
    await rm(at(root, DAY_FILE));
    const late: string[] = [];
    for (const day of days) late.push(await fileRecord(root, day, {}, { run: 2 }));

    const { pass } = await wake(root, { max_periods_per_run: 1 });

    expect(pass).toMatchObject({ taken: [late[1]!], stopped_because: "deferred", resume_from: DAY, fault: "packed-file-unreadable" });
    expect(pass.periods).toMatchObject({ days_retaken: ["2026-09-21"] });
    expect(present(root, late)).toEqual([true, false, true]);
  });

  test("indexes larger than the shard's whole download budget leave the ledger as it was", async () => {
    const root = await checkout();
    const listing = FileListing.fromCommit({
      repoRoot: root, folders: OWNS, githubSizes: new Map(), budget: BYTES_PER_MEGABYTE,
      paths: compactIndexPathsOf({ name: "gardener", grain: "raw-and-compact", prefix: ["gardener"] }),
      entries: [{ path: "state/compact/gardener/index/daily.json", blob: "1".repeat(40), size: BYTES_PER_MEGABYTE + 1 }],
      widen: async () => { throw new Error("nothing may be fetched"); },
    });

    const { pass, events } = await wake(root, {}, { listing });

    expect(pass).toMatchObject({
      seen: 0, taken: [], written: [], stopped_because: "failed", resume_from: "state/compact/gardener/index", fault: "manual-action", periods: null,
      stored_bytes: null,
    });
    expect(dataOf(events, "gardener_download_over_budget")).toMatchObject({
      severity: "error", needed_bytes: BYTES_PER_MEGABYTE + 1, max_downloaded_mb: 1,
    });
  });

  test("a PeriodRefused event takes exactly the refusal words the ledger writer answers with", () => {
    expect(PeriodRefusalReasonSchema.options).toEqual([...PERIOD_REFUSALS]);
  });

  test("a finished task takes exactly the stages and codes a writer failure names", () => {
    expect([MaintenanceStageSchema.options, MaintenanceFailureCodeSchema.options]).toEqual([[...MAINTENANCE_STAGES], [...MAINTENANCE_FAILURE_CODES]]);
  });
});
