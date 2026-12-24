/** Does the telemetry-aggregate task summarise each item-health month past full grain once, from every file that holds it, and delete nothing? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LEDGER_DECLARATIONS, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import type { ItemHealthSummaryRow } from "@idhazh/common-contracts";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { ManualActionError, TaskInputError } from "../src/declare-task-errors";
import type { Pass } from "../src/declare-task-pass";
import { readDoorLedger } from "../src/read-door-ledger";
import { FULL_GRAIN_SERIES } from "../src/declare-retention-series";
import { committedPolicy, plantCommittedConfig, runCommittedTask } from "./build-committed-task-run";
import { censusRow, fileCensusDay, fileCensusHistory, monthsBack, packCensus, storedCensusRow, totalsOf, writeCensusIndex } from "./build-item-health-census";
import { makeFolder, removeCheckouts } from "./make-checkout";
import { dataOf } from "./record-gardener-events";

afterAll(removeCheckouts);

const NAME = "telemetry-aggregate";
// The day the fold is run against: fourteen months of full grain keep 2025-07 and everything after it.
const TODAY = "2026-08-30";
const SUMMARY_ROOT = "state/raw/item-health-summary";
// Six months of history, two days each: four of them past the window, and two inside it.
const HISTORY = monthsBack("2025-08-30", 6);

const run = (root: string, changes: Record<string, unknown> = {}, options: { wake?: boolean; periodRange?: readonly [string, string] } = {}) =>
  runCommittedTask(NAME, root, { today: TODAY, changes: { dry_run: false, ...changes }, ...options });

const refusalOf = (work: Promise<unknown>): Promise<Error | null> => work.then(() => null, (error: unknown) => error as Error);

// The day a summary file of a pass names, read off its path, and the months of those days.
const dayOf = (path: string): string => path.split("/").slice(3, 6).join("-");
const daysOf = (pass: Pass): string[] => pass.written.map(dayOf);
const monthsOf = (pass: Pass): string[] => [...new Set(daysOf(pass).map(day => day.slice(0, 7)))];

async function aCheckout(): Promise<string> {
  const root = await makeFolder();
  await plantCommittedConfig(root);
  return root;
}

async function aCensus(months: readonly string[] = HISTORY): Promise<{ root: string; rows: ItemHealthRow[]; files: string[] }> {
  const root = await aCheckout();
  return { root, ...await fileCensusHistory(root, months) };
}

/** The summaries a live pass filed, read back from the files it names. */
async function summariesFiled(root: string, pass: Pass): Promise<ItemHealthSummaryRow[]> {
  const { door } = await readDoorLedger(root, "item-health-summary");
  const rows: ItemHealthSummaryRow[] = [];
  for (const path of pass.written) {
    const file = await readStoredLedgerFile({
      root: join(root, "state"), path: path.slice("state/".length), registration: door.registryEntry, admission: LEDGER_DECLARATIONS["item-health-summary"].admission,
    });
    rows.push(...file.rows.map(held => held.row));
  }
  return rows;
}

const bytesOf = (root: string, files: readonly string[]) => Promise.all(files.map(path => readFile(join(root, ...path.split("/")))));

// Every total the summaries say, held to an independent count of the rows that were filed, in both directions.
function expectNoTotalLost(summaries: readonly ItemHealthSummaryRow[], rows: readonly ItemHealthRow[], months: readonly string[]): void {
  const expected = totalsOf(rows.filter(row => months.includes(row.date.slice(0, 7))));
  expect(summaries.length).toBe(expected.size);
  for (const each of summaries) expect([each.items, each.failed, each.sum_ms ?? 0]).toEqual([...(expected.get(`${each.date} ${each.stage}`) ?? [])]);
}

describe("the declaration the task serves", () => {
  test("keeps the census for its full-grain series, and files its summaries into the one ledger it appends to", () => {
    const policy = committedPolicy(NAME);

    expect(policy.kind).toBe("retention");
    expect(policy.kind === "retention" && policy.series?.[FULL_GRAIN_SERIES]).toEqual(policy.window);
    expect(policy.owns).toEqual([]);
    expect(policy.appends_to).toEqual(["item-health-summary"]);
    expect(policy.reads).toEqual(["state/compact/item-health", "state/compact/item-health-summary", "state/raw/item-health", "state/raw/item-health-summary"]);
    expect(policy.max_deletes_per_run).toBeNull();
  });
});

describe("which months a pass folds", () => {
  let shared: { root: string; rows: ItemHealthRow[]; files: string[] };
  beforeAll(async () => { shared = await aCensus(); });

  // A dry run folds in memory and names the files it would file, so it says which months it took without changing the tree.
  const dry = (changes: Record<string, unknown> = {}, options: { wake?: boolean; periodRange?: readonly [string, string] } = {}) =>
    run(shared.root, { dry_run: true, ...changes }, options);

  test("are the months past the full-grain window and the lookback before it, and never a month inside the window", async () => {
    const { pass } = await dry();

    expect(daysOf(pass)).toEqual(["2025-04-04", "2025-04-17", "2025-05-04", "2025-05-17", "2025-06-04", "2025-06-17"]);
  });

  test.each<[number, string[]]>([
    [1, ["2025-05", "2025-06"]],
    [20, ["2025-03", "2025-04", "2025-05", "2025-06"]],
  ])("are as many as the declaration's lookback reaches: %d", async (lookback, months) => {
    const { pass } = await dry({ lookback });

    expect(monthsOf(pass)).toEqual(months);
  });

  test("are the same on a scheduled wake as the window says", async () => {
    const { pass } = await dry({}, { wake: true });

    expect(monthsOf(pass)).toEqual(["2025-04", "2025-05", "2025-06"]);
  });

  test("are only the months a person named, when one named a range", async () => {
    const { pass } = await dry({}, { periodRange: ["2025-03", "2025-04"] });

    expect(monthsOf(pass)).toEqual(["2025-03", "2025-04"]);
    expect([pass.since, pass.until, pass.idle_outcome]).toEqual(["2025-03-01", "2025-04-30", "outside-range"]);
  });

  test.each<[string, readonly [string, string], string]>([
    ["a range into the kept months", ["2025-06", "2025-07"], "backlog range 2025-06 through 2025-07 must end before the kept-month boundary 2025-07"],
    ["a range written backwards", ["2025-04", "2025-03"], "month range starts after it ends: 2025-04 > 2025-03"],
    ["a range of days", ["2025-03-01", "2025-03-31"], "\"2025-03-01\" is not a real YYYY-MM month"],
  ])("are refused for %s, before anything is read", async (_what, periodRange, message) => {
    const refused = await refusalOf(dry({}, { periodRange }));

    expect(refused).toBeInstanceOf(TaskInputError);
    expect(refused?.message).toBe(message);
  });

  test("are none when the full-grain series keeps every month, and no name is read to say so", async () => {
    const forever = { window: { unit: "forever" }, series: { [FULL_GRAIN_SERIES]: { unit: "forever" }, aggregate: { unit: "forever" } } };

    const { pass } = await dry(forever, { wake: true });

    expect([pass.written, pass.taken, pass.stopped_because, pass.since, pass.until]).toEqual([[], [], "exhausted", null, null]);
  });

  test("are those past the window of a series of days as well, to the whole month its oldest day falls in", async () => {
    // 365 days back from 2026-08-30 is 2025-08-30, which keeps August 2025 whole.
    const { pass } = await dry({ window: { unit: "days", value: 365 }, series: { [FULL_GRAIN_SERIES]: { unit: "days", value: 365 }, aggregate: { unit: "forever" } }, lookback: 3 });

    expect(monthsOf(pass)).toEqual(["2025-04", "2025-05", "2025-06", "2025-07"]);
  });
});

describe("a pass that folds", () => {
  test("files one summary for each day and stage of each month past full grain, each total what the rows say, and no census file is touched", async () => {
    const { root, rows, files } = await aCensus();
    const before = await bytesOf(root, files);
    expect(existsSync(join(root, SUMMARY_ROOT))).toBe(false);

    const { pass } = await run(root);

    expect(monthsOf(pass)).toEqual(["2025-04", "2025-05", "2025-06"]);
    expect(pass.written).toHaveLength(6);
    for (const path of pass.written) expect(path).toMatch(/^state\/raw\/item-health-summary\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f-]{36}\.parquet$/);
    expectNoTotalLost(await summariesFiled(root, pass), rows, ["2025-04", "2025-05", "2025-06"]);
    expect(await bytesOf(root, files)).toEqual(before);
    // The first summary is what makes the summary's folder, so a month never waits for it.
    expect(existsSync(join(root, SUMMARY_ROOT))).toBe(true);
  });

  test("says what it took and left like any retention pass: it takes no file, over the window it holds, and names its files as written and not as reports", async () => {
    const { root } = await aCensus();

    const { pass, events } = await run(root);

    expect([pass.collection, pass.since, pass.until, pass.ceiling, pass.dry_run]).toEqual([SUMMARY_ROOT, null, "2025-06-30", null, false]);
    expect([pass.seen, pass.selected, pass.taken, pass.bytes_freed, pass.stopped_because, pass.resume_from, pass.appended]).toEqual([0, 0, [], 0, "exhausted", null, []]);
    expect(dataOf(events, "gardener_window_chosen")).toMatchObject({ collection: SUMMARY_ROOT, since: null, until: "2025-06-30", dry_run: false });
  });

  test("files under the writer this pass is, which every reader of the ledger verifies", async () => {
    const { root } = await aCensus(["2025-05"]);

    const { pass } = await run(root);

    const door = (await readDoorLedger(root, "item-health-summary")).door;
    const [path] = pass.written;
    const { envelope } = await readStoredLedgerFile({
      root: join(root, "state"), path: (path ?? "").slice("state/".length), registration: door.registryEntry, admission: LEDGER_DECLARATIONS["item-health-summary"].admission,
    });
    expect([envelope.tier, envelope.ledger, envelope.covers]).toEqual(["raw", "item-health-summary", "2025-05-04"]);
    expect(envelope.identity).toMatchObject({ job: "run-tasks", shard: 0, attempt: 1, producer: "gardener.tasks.telemetry_aggregate" });
  });

  test("does not summarise a month again once its summary is filed, and never deletes a summary, whatever the aggregate series says", async () => {
    const { root } = await aCensus();

    const first = await run(root);
    const filed = await bytesOf(root, first.pass.written);
    const again = await run(root, { series: { [FULL_GRAIN_SERIES]: { unit: "months", value: 14 }, aggregate: { unit: "months", value: 16 } } });

    expect(first.pass.written).toHaveLength(6);
    expect([again.pass.written, again.pass.taken]).toEqual([[], []]);
    expect(await bytesOf(root, first.pass.written)).toEqual(filed);
  });

  test("does not summarise a month again after the summary ledger's compaction has packed its raw files", async () => {
    const { root } = await aCensus();
    const first = await run(root);
    // A range a person named packs those months' raw summaries into day files.
    await runCommittedTask("compact-item-health-summary", root, {
      today: TODAY, periodRange: ["2025-04", "2025-06"], changes: { max_periods_per_run: 100 },
    });
    expect(first.pass.written.filter(path => existsSync(join(root, ...path.split("/"))))).toEqual([]);

    const { pass } = await run(root);

    expect(pass.written).toEqual([]);
  });

  test("folds a month whose neighbour past the window has a summary already, and only that one", async () => {
    const { root } = await aCensus();
    await run(root, {}, { periodRange: ["2025-04", "2025-04"] });

    const { pass } = await run(root);

    expect(monthsOf(pass)).toEqual(["2025-05", "2025-06"]);
  });

  test("changes nothing on a dry run, which still names each file it would file", async () => {
    const { root, files } = await aCensus();
    const before = await bytesOf(root, files);

    const { pass } = await run(root, { dry_run: true });

    expect(pass.dry_run).toBe(true);
    expect(pass.written).toHaveLength(6);
    expect(await bytesOf(root, files)).toEqual(before);
    expect(existsSync(join(root, SUMMARY_ROOT))).toBe(false);
  });

  test("summarises the month past the window and not the day of the month inside it, whatever the two hold", async () => {
    const root = await aCheckout();
    const expired = await fileCensusDay(root, "2025-04-09", [censusRow({ day: "2025-04-09", number: 1, stage: "publish" })]);
    const kept = await fileCensusDay(root, "2025-07-09", [censusRow({ day: "2025-07-09", number: 1, stage: "publish" })]);
    const before = await bytesOf(root, [expired, kept]);

    const { pass } = await run(root);

    expect(daysOf(pass)).toEqual(["2025-04-09"]);
    expect(await bytesOf(root, [expired, kept])).toEqual(before);
  });

  test("files nothing and says nothing happened, over a checkout that holds no census at all", async () => {
    const root = await aCheckout();

    const { pass } = await run(root);

    expect([pass.written, pass.taken, pass.stopped_because, pass.idle_outcome]).toEqual([[], [], "exhausted", "not-due"]);
    expect(existsSync(join(root, "state"))).toBe(false);
  });
});

describe("a month is read settled, a day at a time, from the file that serves each day", () => {
  const MONTH = "2025-04";
  const days = [`${MONTH}-04`, `${MONTH}-17`];
  // Two days of the month, an item each for three stages, from the same census every tier is built from.
  const rowsOf = (day: string): ItemHealthRow[] => (["plan", "fetch", "publish"] as const).map((stage, number) => censusRow({ day, number: number + 1, stage }));
  const census = days.flatMap(rowsOf);

  const build: Record<string, (root: string) => Promise<void>> = {
    "raw files": async root => { for (const day of days) await fileCensusDay(root, day, rowsOf(day)); },
    "day files": async root => {
      const entries = [];
      for (const day of days) entries.push((await packCensus(root, { period: "daily", covers: day, rows: rowsOf(day).map(row => storedCensusRow(row)) })).entry);
      await writeCensusIndex(root, "daily", entries);
    },
    "a month file": async root => {
      const { entry } = await packCensus(root, { period: "monthly", covers: MONTH, rows: census.map(row => storedCensusRow(row)) });
      await writeCensusIndex(root, "monthly", [entry]);
    },
    "a year file": async root => {
      const { entry } = await packCensus(root, { period: "yearly", covers: "2025", rows: census.map(row => storedCensusRow(row)) });
      await writeCensusIndex(root, "yearly", [entry]);
    },
  };

  for (const [wake, how] of [[true, "on a scheduled wake"], [false, "over whole folders"]] as const) {
    test.each(Object.keys(build))(`%s serve the month: the same summaries ${how}`, async (kind) => {
      const root = await aCheckout();
      await build[kind]?.(root);

      const { pass } = await run(root, {}, { wake });

      expect(daysOf(pass)).toEqual(days);
      expectNoTotalLost(await summariesFiled(root, pass), census, [MONTH]);
    });
  }

  test("a re-run replaces its first try, and of two rows of one item the one that names the machine that ran it stands", async () => {
    const root = await aCheckout();
    const day = "2025-04-04";
    const writer = { job: "assemble" } as const;
    // The first try files three items, and the re-run, the same unit at attempt 2, files only two: it replaces all three.
    await fileCensusDay(root, day, [1, 2, 3].map(number => censusRow({ day, number, stage: "publish" })), { ...writer, attempt: 1, writtenAtMs: 1_000 });
    const rerun = [1, 2].map(number => censusRow({ day, number, stage: "publish" }));
    await fileCensusDay(root, day, rerun, { ...writer, attempt: 2, writtenAtMs: 2_000 });
    // The work shard that ran item 1 files the same key with its machine named and a different clock, after the census.
    const work = censusRow({ day, number: 1, stage: "publish", cells: { machine_job: "work", machine_shard: 0, fetch_ms: 7, extract_ms: 7, summarize_ms: 7 } });
    await fileCensusDay(root, day, [work], { job: "work", writtenAtMs: 3_000 });

    const { pass } = await run(root);

    const settled = [work, rerun[1] as ItemHealthRow];
    expectNoTotalLost(await summariesFiled(root, pass), settled, [day.slice(0, 7)]);
    expect((await summariesFiled(root, pass))[0]).toMatchObject({ items: 2, sum_ms: 21 + 64_300 * (1 + (2 % 3)) });
  });
});

describe("a month that cannot be read as the ledger holds it is not summarised, because it is summarised once", () => {
  test("a compact file this build cannot read stops the pass with the file's name, files nothing, and leaves the census as it was", async () => {
    const root = await aCheckout();
    const rows = ["2025-04-04", "2025-04-17"].flatMap(day => [censusRow({ day, number: 1, stage: "publish" })]);
    const { path, entry } = await packCensus(root, { period: "monthly", covers: "2025-04", rows: rows.map(row => storedCensusRow(row)) });
    await writeCensusIndex(root, "monthly", [entry]);
    await writeFile(join(root, ...path.split("/")), "SECRET-TEXT: damaged\n");

    const refused = await refusalOf(run(root));

    expect(refused).toBeInstanceOf(ManualActionError);
    expect(refused?.message).toBe(`${path} cannot be read (unsupported-container), so the days it serves have no rows to read`);
    expect(existsSync(join(root, SUMMARY_ROOT))).toBe(false);
  });

  test("a family that takes no new rows stops a live pass before it folds anything, and a dry run still says what it would do", async () => {
    const { root } = await aCensus();
    const registry = JSON.parse(await readFile(join(root, "config", "ledgers.json"), "utf8")) as { families: { name: string; lifecycle_status: string }[] };
    for (const family of registry.families) if (family.name === "item-health-summary") family.lifecycle_status = "paused";
    await writeFile(join(root, "config", "ledgers.json"), JSON.stringify(registry));

    const refused = await refusalOf(run(root));
    const { pass } = await run(root, { dry_run: true });

    expect(refused).toBeInstanceOf(ManualActionError);
    expect(refused?.message).toContain("item-health-summary family takes no new rows");
    expect(existsSync(join(root, SUMMARY_ROOT))).toBe(false);
    expect(pass.written).toHaveLength(6);
  });

  test("a declaration that does not read the census is refused, never read as a census that is empty", async () => {
    const { root } = await aCensus();

    const refused = await refusalOf(run(root, { reads: [] }));

    expect(refused).toBeInstanceOf(TaskInputError);
    expect(refused?.message).toContain("owns or reads");
  });

  test("a registry that does not register the summary ledger stops the pass before anything is folded", async () => {
    const { root } = await aCensus();
    await rm(join(root, "config", "ledgers.json"));

    const refused = await refusalOf(run(root));

    expect(refused).toMatchObject({ file: "config/ledgers.json", rule: "missing" });
    expect(existsSync(join(root, SUMMARY_ROOT))).toBe(false);
  });
});
