/** What does a wake leave when a UTC month closes or a UTC year packs, and what does it refuse to lose? */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CompactIndexSchema } from "@idhazh/common-contracts";
import { serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { daysFromTo, daysOfMonth } from "../src/name-utc-periods";
import { removeCheckouts } from "./make-checkout";
import { dataOf } from "./record-gardener-events";
import { makeCompactionCheckout as checkout, sizeNamedFiles, wakeCompaction as wake } from "./wake-compaction";
import { buildRecordRow, fileHostCapture, fileHostYear, fileRecord, packRecord, writeIndex } from "./write-gardener-record";

// A wake on 2026-09-27 may close July, so a cap wide enough packs every due day of the ledger's first wake.
const WIDE = { max_periods_per_run: 200 };
const MONTH_FILE = "state/compact/gardener/monthly/2026/07.parquet";
const YEAR_FILE = "state/compact/gardener/yearly/2026/2026.parquet";
const YEAR_WAKE = { today: "2027-03-20" };
// 2026 may pack 77 days after it ends, which is 2027-03-18.
const YEAR_POLICY = { monthly_keep_days: 77 };
const MONTHS_OF_2026 = Array.from({ length: 12 }, (_unused, month) => `2026-${String(month + 1).padStart(2, "0")}`);
// The host ledger declares that a file no build can read is left for a person.
const HOST = { ledger: "host-fingerprint", owns: ["state/raw/host-fingerprint", "state/compact/host-fingerprint"], ...WIDE };
const HOST_DAY_FILE = "state/compact/host-fingerprint/daily/2026/07/05.parquet";
const HOST_MONTH_FILE = "state/compact/host-fingerprint/monthly/2026/07.parquet";

afterEach(removeCheckouts);

const at = (root: string, path: string): string => join(root, ...path.split("/"));
const present = (root: string, paths: readonly string[]): boolean[] => paths.map(path => existsSync(at(root, path)));
const dayFile = (day: string): string => `state/compact/gardener/daily/${day.replaceAll("-", "/")}.parquet`;
const monthFile = (month: string): string => `state/compact/gardener/monthly/${month.replace("-", "/")}.parquet`;
const indexPath = (period: string): string => `state/compact/gardener/index/${period}.json`;
const indexOf = async (root: string, period: string) => CompactIndexSchema.parse(JSON.parse(await readFile(at(root, indexPath(period)), "utf8")));
const setAsideOf = (path: string): string => path.replace("state/", "state/raw/gardener/set-aside/");

/** A ledger whose first wake packed these UTC days of July, and every later day due, so the next wake closes July. */
async function packedDays(days: readonly string[]): Promise<string> {
  const root = await checkout();
  for (const day of days) await fileRecord(root, day);
  await wake(root, WIDE);
  return root;
}

/** A host ledger whose first wake packed 5 July from one capture, so the next wake closes July. */
async function packedHostDay(): Promise<string> {
  const root = await checkout();
  await fileHostCapture(root, "2026-07-05");
  await wake(root, HOST);
  return root;
}

/** 2026 held as twelve month files beside January 2027, two rows each, and every day since quiet. */
async function finishedYear(): Promise<string> {
  const root = await checkout();
  const entries = [];
  for (const month of [...MONTHS_OF_2026, "2027-01"]) {
    const path = await packRecord(root, { period: "monthly", covers: month, rows: [buildRecordRow(`${month}-05`), buildRecordRow(`${month}-20`)] });
    entries.push({ covers: month, rows: 2, bytes: (await stat(at(root, path))).size, state: "packed" as const });
  }
  await writeIndex(root, "monthly", entries);
  await writeIndex(root, "daily", [], daysFromTo("2027-02-01", "2027-03-18"));
  await writeIndex(root, "yearly", []);
  return root;
}

/** A host ledger with 2026 due: its monthly index names a file for each month and January 2027, and none of them is there. */
async function finishedHostYear(): Promise<string> {
  const root = await checkout();
  const months = [...MONTHS_OF_2026, "2027-01"].map(covers => ({ covers, rows: 1, bytes: 1, state: "packed" as const }));
  await writeIndex(root, "monthly", months, [], "host-fingerprint");
  await writeIndex(root, "daily", [], daysFromTo("2027-02-01", "2027-03-18"), "host-fingerprint");
  await writeIndex(root, "yearly", [], [], "host-fingerprint");
  return root;
}

async function rewriteMonthlyIndex(root: string, change: (entries: Awaited<ReturnType<typeof indexOf>>["entries"]) => unknown[]): Promise<void> {
  const index = await indexOf(root, "monthly");
  await writeFile(at(root, indexPath("monthly")), serializeCompactIndex({ ...index, entries: change(index.entries) as typeof index.entries }));
}

describe("a compaction's month step", () => {
  test("a month closes without the days it cannot read, names them lost, counts the file it set aside, and a quiet month is empty", async () => {
    const days = ["2026-07-05", "2026-07-10", "2026-07-15", "2026-07-20"];
    const root = await packedDays(days);
    // 07-10 lost its entry and file, 07-15 its file alone, and 07-20 holds no ledger file.
    const daily = await indexOf(root, "daily");
    await writeFile(at(root, indexPath("daily")), serializeCompactIndex({ ...daily, entries: daily.entries.filter(entry => entry.covers !== "2026-07-10") }));
    await rm(at(root, dayFile("2026-07-10")));
    await rm(at(root, dayFile("2026-07-15")));
    await writeFile(at(root, dayFile("2026-07-20")), "not a ledger file\n");

    const { pass } = await wake(root, WIDE, { today: "2026-10-20" });

    const lost = ["2026-07-10", "2026-07-15", "2026-07-20"];
    expect(pass.periods).toMatchObject({
      months_closed: ["2026-07"], lost_days: lost, set_aside_paths: [dayFile("2026-07-20")], monthly_mark: "2026-08",
    });
    expect(pass.periods?.empty_periods).toContain("2026-08");
    expect(pass.recovered.filter(note => note.subject === "2026-07-20").map(note => note.note)).toEqual(["set-aside", "recorded-lost"]);
    const monthly = await indexOf(root, "monthly");
    expect(monthly.entries).toMatchObject([{ covers: "2026-07", rows: 1, state: "packed", lost_days: lost, set_aside: 1 }]);
    expect(monthly.coverage).toMatchObject([{ covers: "2026-08", state: "empty", lost_days: [] }]);
    const left = await indexOf(root, "daily");
    expect([...left.entries, ...left.coverage].filter(each => each.covers < "2026-09")).toEqual([]);
    expect(await readFile(at(root, setAsideOf(dayFile("2026-07-20"))), "utf8")).toBe("not a ledger file\n");
    expect(present(root, [dayFile("2026-07-05"), dayFile("2026-07-20"), MONTH_FILE])).toEqual([false, false, true]);
  });

  test("a month a raw day waits in is held while the day is taken again, and closes at the next wake", async () => {
    const root = await packedDays(["2026-07-05", "2026-07-20"]);
    await fileRecord(root, "2026-07-20", {}, { run: 2 });

    const held = await wake(root, WIDE);

    expect(held.pass.periods).toMatchObject({ months_closed: [], days_retaken: ["2026-07-20"], monthly_mark: null });

    const closed = await wake(root, WIDE);
    expect(closed.pass.periods).toMatchObject({ months_closed: ["2026-07"], monthly_mark: "2026-07" });
    expect((await indexOf(root, "monthly")).entries).toMatchObject([{ covers: "2026-07", rows: 3, lost_days: [], set_aside: 0 }]);
  });

  test("a month file left by a pass that stopped before its indexes is kept as it is", async () => {
    const root = await packedDays(["2026-07-05", "2026-07-20"]);
    const files = [indexPath("daily"), dayFile("2026-07-05"), dayFile("2026-07-20")];
    const before = await Promise.all(files.map(path => readFile(at(root, path))));
    await wake(root, WIDE);
    const month = await readFile(at(root, MONTH_FILE));
    for (const [position, path] of files.entries()) {
      await mkdir(dirname(at(root, path)), { recursive: true });
      await writeFile(at(root, path), before[position]!);
    }
    await writeIndex(root, "monthly", []);

    const { pass } = await wake(root, WIDE);

    expect(pass.recovered).toContainEqual({ note: "index-rebuilt", subject: "2026-07" });
    expect(await readFile(at(root, MONTH_FILE))).toEqual(month);
    expect((await indexOf(root, "monthly")).entries).toMatchObject([{ covers: "2026-07", rows: 2 }]);
    expect(present(root, files.slice(1))).toEqual([false, false]);
  });

  test("a month file that does not hold what its days hold refuses the month and keeps every file", async () => {
    const root = await packedDays(["2026-07-05", "2026-07-20"]);
    await packRecord(root, { period: "monthly", covers: "2026-07", rows: [buildRecordRow("2026-07-05")] });
    await writeIndex(root, "monthly", []);

    const { pass, events } = await wake(root, WIDE);

    expect(pass).toMatchObject({ stopped_because: "failed", resume_from: "2026-07", fault: "manual-action" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({
      step: "close-months", period: "2026-07", fault: "manual-action", reason: "target-conflict",
    });
    expect(present(root, [dayFile("2026-07-05"), dayFile("2026-07-20"), MONTH_FILE])).toEqual([true, true, true]);
  });
});

describe("a compaction's year step", () => {
  test("a year packs from its months, adopting an unnamed one, carrying what they lost and calling a month with nothing left lost", async () => {
    const root = await finishedYear();
    // April's entry is gone but its file stands, June's entry and file are gone, and September's file is no ledger file.
    await rm(at(root, monthFile("2026-06")));
    await writeFile(at(root, monthFile("2026-09")), "not a ledger file\n");
    await rewriteMonthlyIndex(root, entries => entries
      .filter(entry => entry.covers !== "2026-04" && entry.covers !== "2026-06")
      .map(entry => (entry.covers === "2026-03" ? { ...entry, lost_days: ["2026-03-14"], set_aside: 2 } : entry)));

    const { pass } = await wake(root, YEAR_POLICY, YEAR_WAKE);

    const newlyLost = [...daysOfMonth("2026-06"), ...daysOfMonth("2026-09")];
    expect(pass.periods).toMatchObject({
      years_packed: ["2026"], yearly_mark: "2026", lost_days: ["2026-03-14", ...newlyLost], set_aside_paths: [monthFile("2026-09")],
    });
    expect(pass.recovered).toContainEqual({ note: "index-rebuilt", subject: "2026-04" });
    expect((await indexOf(root, "yearly")).entries).toMatchObject([
      { covers: "2026", rows: 20, state: "packed", lost_days: ["2026-03-14", ...newlyLost], set_aside: 3 },
    ]);
    expect((await indexOf(root, "monthly")).entries.map(entry => entry.covers)).toEqual(["2027-01"]);
    expect(present(root, [YEAR_FILE, monthFile("2026-04"), monthFile("2027-01")])).toEqual([true, false, true]);
  });

  test("a year whose missing month still has a raw day is refused as a day missing, and nothing moves", async () => {
    const root = await finishedYear();
    await rm(at(root, monthFile("2026-06")));
    await rewriteMonthlyIndex(root, entries => entries.filter(entry => entry.covers !== "2026-06"));
    const raw = await fileRecord(root, "2026-06-10");

    const { pass, events } = await wake(root, YEAR_POLICY, YEAR_WAKE);

    expect(pass).toMatchObject({ taken: [], written: [], stopped_because: "failed", resume_from: "2026", fault: "manual-action" });
    const refused = events.flatMap(event => (event.type === "gardener_period_refused" && event.data.step === "pack-years" ? [event.data] : []));
    expect(refused).toMatchObject([{ period: "2026", ledger_fault: "day-missing" }]);
    expect(present(root, [raw, YEAR_FILE, monthFile("2026-05")])).toEqual([true, false, true]);
  });

  test("a year file no entry names stands for the year before any month is read", async () => {
    const root = await finishedYear();
    const rows = MONTHS_OF_2026.flatMap(month => [buildRecordRow(`${month}-05`), buildRecordRow(`${month}-20`)]);
    await packRecord(root, { period: "yearly", covers: "2026", rows });
    await writeIndex(root, "yearly", []);
    await rm(at(root, monthFile("2026-06")));
    const own = await readFile(at(root, YEAR_FILE));

    const { pass } = await wake(root, YEAR_POLICY, YEAR_WAKE);

    expect(pass.periods).toMatchObject({ years_packed: ["2026"], lost_days: [] });
    expect(pass.recovered).toEqual([{ note: "index-rebuilt", subject: "2026" }]);
    expect(await readFile(at(root, YEAR_FILE))).toEqual(own);
    expect((await indexOf(root, "yearly")).entries).toMatchObject([{ covers: "2026", rows: 24, lost_days: [], set_aside: 0 }]);
    expect((await indexOf(root, "monthly")).entries.map(entry => entry.covers)).toEqual(["2027-01"]);
    expect(present(root, [monthFile("2026-01"), monthFile("2027-01")])).toEqual([false, true]);
  });

  test("a ledger that began inside the year packs it from its first month and calls no earlier day lost", async () => {
    const root = await finishedYear();
    const early = ["2026-01", "2026-02"];
    for (const month of early) await rm(at(root, monthFile(month)));
    await rewriteMonthlyIndex(root, entries => entries.filter(entry => !early.includes(entry.covers)));

    const { pass } = await wake(root, YEAR_POLICY, YEAR_WAKE);

    expect(pass.periods).toMatchObject({ years_packed: ["2026"], lost_days: [] });
    expect((await indexOf(root, "yearly")).entries).toMatchObject([{ covers: "2026", rows: 20, lost_days: [] }]);
  });

  test("a year whose months hold no row is an empty entry with no file", async () => {
    const root = await finishedYear();
    for (const month of MONTHS_OF_2026) await rm(at(root, monthFile(month)));    const january = (await indexOf(root, "monthly")).entries.filter(entry => entry.covers === "2027-01");
    await writeFile(at(root, indexPath("monthly")), serializeCompactIndex({
      ...(await indexOf(root, "monthly")), entries: january, coverage: MONTHS_OF_2026.map(covers => ({ covers, state: "empty" as const })),
    }));

    const { pass } = await wake(root, YEAR_POLICY, YEAR_WAKE);

    expect(pass.periods).toMatchObject({ years_packed: [], yearly_mark: "2026", lost_days: [] });
    expect(pass.periods?.empty_periods).toContain("2026");
    const yearly = await indexOf(root, "yearly");
    expect(yearly.entries).toEqual([]);
    expect(yearly.coverage).toMatchObject([{ covers: "2026", state: "empty" }]);
    expect(present(root, [YEAR_FILE])).toEqual([false]);
  });
});

type PlantedWake = Readonly<{
  root: string;
  knobs: Record<string, unknown>;
  context: Parameters<typeof wake>[2];
  // Every file the wake may change or delete, the files it makes, and what its pass says it did.
  files: readonly string[];
  made: readonly string[];
  did: Record<string, unknown>;
}>;

/** 2026 due to pack, a late file in closed January 2027 and a new day, woken over a range that reaches them all. */
async function busyYearWake(): Promise<PlantedWake> {
  const root = await finishedYear();
  const raw = [await fileRecord(root, "2027-01-10", {}, { run: 2 }), await fileRecord(root, "2027-03-19")];
  const months = [...MONTHS_OF_2026, "2027-01"].map(monthFile);
  const indexes = ["daily", "monthly", "yearly"].map(indexPath);
  return {
    root, knobs: YEAR_POLICY, context: { today: "2027-03-21", operator_range: ["2026-01", "2027-03"] },
    files: [...raw, ...months, ...indexes], made: [YEAR_FILE, dayFile("2027-03-19")],
    did: { periods: expect.objectContaining({ years_packed: ["2026"], days_packed: expect.arrayContaining(["2027-03-19"]) }),
      recovered: expect.arrayContaining([{ note: "reopened-month", subject: "2027-01" }]) },
  };
}

/** A tree where one wake closes July, and every file it may touch. */
async function closingMonthWake(): Promise<PlantedWake> {
  const days = ["2026-07-05", "2026-07-20"];
  const root = await packedDays(days);
  return {
    root, knobs: WIDE, context: { today: "2026-09-27" }, files: [...days.map(dayFile), indexPath("daily")], made: [MONTH_FILE],
    did: { periods: expect.objectContaining({ months_closed: ["2026-07"] }) },
  };
}

describe("the steps of a wake, years first, then months, then days", () => {
  test("a year packs before any day is taken, so a late raw file of that year is refused and kept", async () => {
    const root = await finishedYear();
    const late = await fileRecord(root, "2026-05-20", {}, { run: 2 });

    // Only a range a person named reaches a raw day older than a re-run can write into.
    const { pass } = await wake(root, YEAR_POLICY, { ...YEAR_WAKE, operator_range: ["2026-01", "2026-12"] });

    expect(pass.periods).toMatchObject({ years_packed: ["2026"] });
    expect(pass).toMatchObject({ stopped_because: "deferred", resume_from: "2026-05-20", fault: "no-month-to-reopen" });
    expect((await indexOf(root, "yearly")).entries).toMatchObject([{ covers: "2026", rows: 24 }]);
    expect(present(root, [late])).toEqual([true]);
  });

  test.each([
    ["that packs a year, re-opens a month and packs a new day", busyYearWake],
    ["that closes a month", closingMonthWake],
  ])("a dry run of a wake %s reports what the live wake then does, and changes no file", async (_what, plant) => {
    const { root, knobs, context, files, made, did } = await plant();
    const before = await Promise.all(files.map(path => readFile(at(root, path))));
    const standing = await sizeNamedFiles(root);

    const dry = await wake(root, { ...knobs, dry_run: true }, context);

    expect(await Promise.all(files.map(path => readFile(at(root, path))))).toEqual(before);
    expect(present(root, made)).toEqual(made.map(() => false));
    const live = await wake(root, knobs, context);
    expect(live.pass).toMatchObject(did);
    // A dry run leaves the tree as it was, so it records the size the tree holds now, not the size the live wake leaves.
    expect(dry.pass).toEqual({ ...live.pass, dry_run: true, stored_bytes: standing });
    expect(live.pass.stored_bytes).toBe(await sizeNamedFiles(root));
    expect(present(root, made)).toEqual(made.map(() => true));
  });

  test.each([
    ["two budgets, so the earlier step names what is next", false, { stopped_because: "ceiling", resume_from: "2026-08", fault: null }],
    ["a budget and then a refusal, so the refusal ends the pass", true, { stopped_because: "deferred", resume_from: "2026-09-20", fault: "packed-file-unreadable" }],
  ])("a wake whose steps stop for %s", async (_what, refused, stop) => {
    const root = await packedDays(["2026-07-05", "2026-08-05", "2026-09-20"]);
    if (refused) {
      await rm(at(root, dayFile("2026-09-20")));
      await fileRecord(root, "2026-09-20", {}, { run: 2 });
    }

    const { pass } = await wake(root, { max_periods_per_run: 1 }, { today: "2026-10-20" });

    expect(pass.periods).toMatchObject({ months_closed: ["2026-07"] });
    expect(pass).toMatchObject(stop);
  });
});

describe("a compaction over a ledger that keeps unreadable members for a person", () => {
  test.each([
    ["is gone", (path: string) => rm(path)],
    ["cannot be read", (path: string) => writeFile(path, "not a ledger file\n")],
  ])("closes no month around a day file that %s, and moves nothing aside", async (_what, damage) => {
    const root = await packedHostDay();
    await damage(at(root, HOST_DAY_FILE));

    const { pass, events } = await wake(root, HOST);

    expect(pass).toMatchObject({ resume_from: "2026-07", fault: "packed-file-unreadable" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ step: "close-months", period: "2026-07" });
    expect(present(root, [HOST_MONTH_FILE, setAsideOf(HOST_DAY_FILE)])).toEqual([false, false]);
  });

  test("refuses a month file no index names, though it holds what its days hold", async () => {
    const root = await packedHostDay();
    const files = ["state/compact/host-fingerprint/index/daily.json", HOST_DAY_FILE];
    const before = await Promise.all(files.map(path => readFile(at(root, path))));
    await wake(root, HOST);
    for (const [position, path] of files.entries()) {
      await mkdir(dirname(at(root, path)), { recursive: true });
      await writeFile(at(root, path), before[position]!);
    }
    await writeIndex(root, "monthly", [], [], "host-fingerprint");

    const { pass } = await wake(root, HOST);

    expect(pass).toMatchObject({ stopped_because: "failed", resume_from: "2026-07", fault: "manual-action" });
    expect(present(root, [HOST_DAY_FILE, HOST_MONTH_FILE])).toEqual([true, true]);
  });

  test("packs no year around a month file its entry names that is gone", async () => {
    const root = await finishedHostYear();

    const { pass, events } = await wake(root, { ...HOST, ...YEAR_POLICY }, YEAR_WAKE);

    expect(pass).toMatchObject({ resume_from: "2026", fault: "packed-file-unreadable" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ step: "pack-years", ledger_fault: "file-missing" });
  });

  test("refuses a year file no index names rather than keeping it", async () => {
    const root = await finishedHostYear();
    const year = await fileHostYear(root, "2026-07-05");

    const { pass } = await wake(root, { ...HOST, ...YEAR_POLICY }, YEAR_WAKE);

    expect(pass).toMatchObject({ stopped_because: "failed", resume_from: "2026", fault: "manual-action" });
    expect(present(root, [year])).toEqual([true]);
  });
});
