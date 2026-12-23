/** Is a day of a ledger read from the one place that serves it, one compact file at a time, and refused rather than read short when a source cannot be read? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LEDGER_DECLARATIONS, serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { createLedgerDayReader } from "../src/create-ledger-day-reader";
import { ManualActionError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import { readLedgerIndexes } from "../src/read-ledger-indexes";
import { censusRow, fileCensusDay, packCensus, storedCensusRow, writeCensusIndex } from "./build-item-health-census";
import { makeFolder, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const FOLDERS = { name: "item-health", grain: "raw-and-compact", prefix: ["item-health"] } as const;
const REGISTRATION = { name: "item-health", family: "item-health", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["item-health"] } as const;
const TREES = ["state/raw/item-health", "state/compact/item-health"];

// Each row says where it was filed by its source id, so what a day reads is a list of names.
const mark = (day: string, source: string, number = 1) => censusRow({ day, number, stage: "publish", cells: { source_id: source } });

async function readerOver(root: string) {
  const listing = await FileListing.fromDisk(root, TREES, { paths: TREES });
  const indexes = await readLedgerIndexes({ repoRoot: root, listing, ledger: "item-health", folders: FOLDERS });
  return createLedgerDayReader({ repoRoot: root, listing, folders: FOLDERS, registration: REGISTRATION, declaration: LEDGER_DECLARATIONS["item-health"], indexes });
}

const namesOn = async (reader: Awaited<ReturnType<typeof readerOver>>, day: string): Promise<string[]> => (await reader.readDay(day)).map(row => row.source_id);
const refusalOf = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as Error);

// One tree that has every kind of source: a day is named by one of them, and a raw file beside it says whose rows it would be if it were read.
async function everyKindOfSource(): Promise<string> {
  const root = await makeFolder();
  // 2025 is packed as a year: the year's file serves it, and the raw file of one of its days is a late re-run's.
  const year = await packCensus(root, { period: "yearly", covers: "2025", rows: [storedCensusRow(mark("2025-03-04", "from-year")), storedCensusRow(mark("2025-04-04", "from-year-too"))] });
  await fileCensusDay(root, "2025-03-04", [mark("2025-03-04", "raw-in-a-packed-year")]);
  await writeCensusIndex(root, "yearly", [year.entry]);
  // January 2026 is a month file with two days in it, and a raw file for one of them.
  const month = await packCensus(root, { period: "monthly", covers: "2026-01", rows: [storedCensusRow(mark("2026-01-04", "from-month")), storedCensusRow(mark("2026-01-17", "from-month-too"))] });
  await fileCensusDay(root, "2026-01-17", [mark("2026-01-17", "raw-in-a-packed-month")]);
  await writeCensusIndex(root, "monthly", [month.entry]);
  // Two days of February are day files, one day is recorded empty and one lost, each with a raw file that is not read.
  const day = await packCensus(root, { period: "daily", covers: "2026-02-04", rows: [storedCensusRow(mark("2026-02-04", "from-day"))] });
  await fileCensusDay(root, "2026-02-04", [mark("2026-02-04", "raw-in-a-packed-day")]);
  await fileCensusDay(root, "2026-02-05", [mark("2026-02-05", "raw-on-an-empty-day")]);
  await fileCensusDay(root, "2026-02-06", [mark("2026-02-06", "raw-on-a-lost-day")]);
  await writeCensusIndex(root, "daily", [day.entry], [{ covers: "2026-02-05", state: "empty" }, { covers: "2026-02-06", state: "lost" }]);
  // March has no index at all: its raw files are the source, and a re-run replaces its first try.
  await fileCensusDay(root, "2026-03-04", [mark("2026-03-04", "first-try"), mark("2026-03-04", "first-try-too", 2)], { attempt: 1 });
  await fileCensusDay(root, "2026-03-04", [mark("2026-03-04", "re-run")], { attempt: 2 });
  return root;
}

describe("a day is read from the one place that serves it", () => {
  // Reading changes nothing, so the cases that only read share one tree.
  let shared = "";
  beforeAll(async () => { shared = await everyKindOfSource(); });

  test.each<[string, string, string[]]>([
    ["a packed year, ahead of a raw file of one of its days", "2025-03-04", ["from-year"]],
    ["a packed year, which serves every day of it", "2025-04-04", ["from-year-too"]],
    ["a month file, and only the rows filed under the day asked", "2026-01-04", ["from-month"]],
    ["a month file, ahead of a raw file of the day", "2026-01-17", ["from-month-too"]],
    ["a day file, ahead of a raw file of the day", "2026-02-04", ["from-day"]],
    ["nothing, for a day the index records empty, whose raw file is not read", "2026-02-05", []],
    ["nothing, for a day the index records lost, whose raw file is not read", "2026-02-06", []],
    ["the raw files, for a day no index names, and the re-run's rows only", "2026-03-04", ["re-run"]],
    ["nothing, for a day nothing holds", "2026-03-05", []],
  ])("%s", async (_why, day, names) => {
    const reader = await readerOver(shared);

    expect(await namesOn(reader, day)).toEqual(names);
  });

  test("a packed file is read once however many of its days are asked, and let go of when the next one is read", async () => {
    const root = await everyKindOfSource();
    const reader = await readerOver(root);
    const yearFile = "state/compact/item-health/yearly/2025/2025.parquet";

    expect(await namesOn(reader, "2025-03-04")).toEqual(["from-year"]);
    await rm(join(root, ...yearFile.split("/")));
    // The file is gone, and the reader still holds what it read, so other months of the year need no second read, in any order.
    expect(await namesOn(reader, "2025-04-04")).toEqual(["from-year-too"]);
    expect(await namesOn(reader, "2025-03-04")).toEqual(["from-year"]);
    expect(await namesOn(reader, "2026-01-04")).toEqual(["from-month"]);
    const lost = await refusalOf(reader.readDay("2025-04-04"));
    expect(lost).toBeInstanceOf(ManualActionError);
    expect(lost?.message).toContain(`${yearFile} cannot be read (file-missing)`);
  });

  test("a held file is let go on request, and read again when its days are asked for again", async () => {
    const root = await everyKindOfSource();
    const reader = await readerOver(root);
    await namesOn(reader, "2026-01-04");
    await rm(join(root, "state", "compact", "item-health", "monthly", "2026", "01.parquet"));

    reader.release();

    expect((await refusalOf(reader.readDay("2026-01-17")))?.message).toContain("monthly/2026/01.parquet cannot be read (file-missing)");
  });
});

describe("a source this build cannot read is refused, never read as holding nothing", () => {
  test("a compact file that is not a ledger file is refused by its path and one closed word, and says nothing of what it holds", async () => {
    const root = await everyKindOfSource();
    await writeFile(join(root, "state", "compact", "item-health", "monthly", "2026", "01.parquet"), "SECRET-TEXT: not a ledger file\n");
    const reader = await readerOver(root);

    const refused = await refusalOf(reader.readDay("2026-01-04"));

    expect(refused).toBeInstanceOf(ManualActionError);
    expect(refused?.message).toBe("state/compact/item-health/monthly/2026/01.parquet cannot be read (unsupported-container), so the days it serves have no rows to read");
  });

  test("a raw file that cannot be read stops its day, and the day's other files do not hide it", async () => {
    const root = await everyKindOfSource();
    const damaged = await fileCensusDay(root, "2026-03-04", [mark("2026-03-04", "good")], { run: 3 });
    await writeFile(join(root, ...damaged.split("/")), "not a ledger file");
    const reader = await readerOver(root);

    const refused = await refusalOf(reader.readDay("2026-03-04"));

    expect(refused).toBeInstanceOf(ManualActionError);
    expect(refused?.message).toBe(`${damaged} cannot be read (unsupported-container), so the days it serves have no rows to read`);
  });

  test("an index that names a file the commit does not hold is refused naming the file, because the days it serves would be read short", async () => {
    const root = await everyKindOfSource();
    await rm(join(root, "state", "compact", "item-health", "daily", "2026", "02", "04.parquet"));
    const reader = await readerOver(root);

    const refused = await refusalOf(reader.readDay("2026-02-04"));

    expect(refused).toBeInstanceOf(ManualActionError);
    expect(refused?.message).toBe("the item-health daily index names 2026-02-04, and the commit holds no state/compact/item-health/daily/2026/02/04.parquet");
  });

  test("an index the commit holds and this build cannot read is refused by its path, because the days it names would have no source", async () => {
    const root = await everyKindOfSource();
    await writeFile(join(root, "state", "compact", "item-health", "index", "monthly.json"), "SECRET-TEXT: not an index");
    const listing = await FileListing.fromDisk(root, TREES, { paths: TREES });

    const refused = await refusalOf(readLedgerIndexes({ repoRoot: root, listing, ledger: "item-health", folders: FOLDERS }));

    expect(refused).toBeInstanceOf(ManualActionError);
    expect(refused?.message).toBe("state/compact/item-health/index/monthly.json is a compact index this build cannot read (unreadable), so the days it names have no source to be read from");
  });

  test("an index of another period or another ledger is refused as one this build does not read", async () => {
    const root = await everyKindOfSource();
    // A monthly index where the yearly one belongs.
    await writeFile(join(root, "state", "compact", "item-health", "index", "yearly.json"), serializeCompactIndex({
      version: "2026-11-25", ledger: "item-health", period: "monthly", entries: [], coverage: [], expired_through: null,
    }));
    const listing = await FileListing.fromDisk(root, TREES, { paths: TREES });

    const refused = await refusalOf(readLedgerIndexes({ repoRoot: root, listing, ledger: "item-health", folders: FOLDERS }));

    expect(refused?.message).toContain("index/yearly.json is a compact index this build cannot read (mismatch)");
  });
});

describe("the indexes of a ledger no compaction has reached", () => {
  test("are none, and every day is read from its raw files", async () => {
    const root = await makeFolder();
    await fileCensusDay(root, "2026-03-04", [mark("2026-03-04", "raw-only")]);
    const listing = await FileListing.fromDisk(root, TREES, { paths: TREES });

    const indexes = await readLedgerIndexes({ repoRoot: root, listing, ledger: "item-health", folders: FOLDERS });

    expect(indexes).toEqual({ daily: null, monthly: null, yearly: null });
    expect(await namesOn(await readerOver(root), "2026-03-04")).toEqual(["raw-only"]);
  });
});

describe("the rows of a day are settled by the ledger's own declaration", () => {
  // The two writers of one item, the work shard that ran it and the assemble that filed the whole day afterwards.
  test.each<[string, number, number]>([
    ["the work shard filed first", 1_000, 2_000],
    ["the work shard filed last", 2_000, 1_000],
  ])("one row is kept of two that name one key, and it is the one that names the machine that ran the item: %s", async (_order, workAt, censusAt) => {
    const root = await makeFolder();
    const census = mark("2026-03-04", "census", 7);
    const work = censusRow({ day: "2026-03-04", number: 7, stage: "publish", cells: { source_id: "work", machine_job: "work", machine_shard: 0 } });
    await fileCensusDay(root, "2026-03-04", [work], { job: "work", writtenAtMs: workAt });
    await fileCensusDay(root, "2026-03-04", [census], { job: "assemble", writtenAtMs: censusAt });

    expect(await namesOn(await readerOver(root), "2026-03-04")).toEqual(["work"]);
  });
});
