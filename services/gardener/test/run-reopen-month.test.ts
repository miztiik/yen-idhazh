/** What does a wake do with raw files that land in a UTC month after it closed? */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CompactIndexSchema } from "@idhazh/common-contracts";
import { daysFromTo } from "../src/name-utc-periods";
import { removeCheckouts } from "./make-checkout";
import { dataOf } from "./record-gardener-events";
import { makeCompactionCheckout as checkout, wakeCompaction as wake } from "./wake-compaction";
import { buildRecordRow, fileRecord, packRecord, writeIndex } from "./write-gardener-record";

const MONTH_FILE = "state/compact/gardener/monthly/2026/08.parquet";
// 2026-08-25 and 2026-08-30 are still inside the days a GitHub re-run may write into on this day.
const TODAY = { today: "2026-09-20" };

afterEach(removeCheckouts);

const at = (root: string, path: string): string => join(root, ...path.split("/"));
const present = (root: string, paths: readonly string[]): boolean[] => paths.map(path => existsSync(at(root, path)));
const monthlyIndex = async (root: string) => CompactIndexSchema.parse(JSON.parse(await readFile(at(root, "state/compact/gardener/index/monthly.json"), "utf8")));
const setAsideOf = (path: string): string => path.replace("state/", "state/raw/gardener/set-aside/");

/** August 2026 closed with these days' rows and these days lost, and every day since packed as quiet through `dailyMark`. */
async function closedAugust(days: readonly string[], options: { lost?: string[]; dailyMark?: string } = {}): Promise<string> {
  const root = await checkout();
  const path = await packRecord(root, { period: "monthly", covers: "2026-08", rows: days.map(day => buildRecordRow(day)) });
  await writeIndex(root, "monthly", [
    { covers: "2026-08", rows: days.length, bytes: (await stat(at(root, path))).size, state: "packed", lost_days: options.lost ?? [] },
  ]);
  await writeIndex(root, "daily", [], daysFromTo("2026-09-01", options.dailyMark ?? "2026-09-18"));
  await writeIndex(root, "yearly", []);
  return root;
}

describe("a compaction's re-open of a closed month", () => {
  test("late files are settled into the month by key, a lost day is lost no more, and no mark moves", async () => {
    const root = await closedAugust(["2026-08-05", "2026-08-25"], { lost: ["2026-08-30"] });
    // The re-run of 08-25's only unit files the same record again as attempt 2, and 08-30 ran at last.
    const late = [await fileRecord(root, "2026-08-25", { attempt: 2 }), await fileRecord(root, "2026-08-30")];

    const { pass } = await wake(root, {}, TODAY);

    expect(pass.periods).toMatchObject({ monthly_mark: "2026-08", months_closed: [], lost_days: [] });
    expect(pass.recovered).toEqual([{ note: "reopened-month", subject: "2026-08" }]);
    expect(pass.stopped_because).toBe("exhausted");
    expect((await monthlyIndex(root)).entries).toMatchObject([{ covers: "2026-08", rows: 3, lost_days: [], set_aside: 0 }]);
    expect(present(root, late)).toEqual([false, false]);
    expect([...pass.taken]).toEqual(expect.arrayContaining(late));
  });

  test("an empty month a late file landed in is packed from that file", async () => {
    const root = await closedAugust(["2026-08-05"]);
    await rm(at(root, MONTH_FILE));
    await writeIndex(root, "monthly", [], ["2026-08"]);
    await fileRecord(root, "2026-08-25");

    const { pass } = await wake(root, {}, TODAY);

    expect(pass.recovered).toEqual([{ note: "reopened-month", subject: "2026-08" }]);
    expect((await monthlyIndex(root)).entries).toMatchObject([{ covers: "2026-08", rows: 1, state: "packed" }]);
    expect(present(root, [MONTH_FILE])).toEqual([true]);
  });

  test("a late file no pack can read is set aside and counted, and the files past a day's cap wait", async () => {
    const root = await closedAugust(["2026-08-05"]);
    const first = await fileRecord(root, "2026-08-25", {}, { run: 1, writtenAtMs: Date.UTC(2026, 7, 25, 1) });
    const second = await fileRecord(root, "2026-08-25", {}, { run: 2, writtenAtMs: Date.UTC(2026, 7, 25, 2) });
    const stray = `${dirname(first).replaceAll("\\", "/")}/notes.txt`;
    await writeFile(at(root, stray), "not a ledger file\n");

    const { pass } = await wake(root, { max_raw_files_per_period: 1 }, TODAY);

    expect(pass).toMatchObject({ stopped_because: "ceiling", resume_from: "2026-08" });
    expect((await monthlyIndex(root)).entries).toMatchObject([{ covers: "2026-08", rows: 2, set_aside: 1 }]);
    expect(pass.recovered).toEqual([
      { note: "reopened-month", subject: "2026-08" },
      { note: "set-aside", subject: "2026-08-25" },
      { note: "carried-over", subject: "2026-08-25" },
    ]);
    expect(pass.periods?.set_aside_paths).toEqual([stray]);
    expect(present(root, [first, second, stray, setAsideOf(stray)])).toEqual([false, true, false, true]);
  });

  test("a re-open counts against the wake's cap, so a new day waits for the next wake", async () => {
    const root = await closedAugust(["2026-08-05"], { dailyMark: "2026-09-16" });
    const late = await fileRecord(root, "2026-08-25");

    const { pass } = await wake(root, { max_periods_per_run: 1 }, TODAY);

    expect(pass).toMatchObject({ stopped_because: "ceiling", resume_from: "2026-09-17" });
    expect(pass.periods).toMatchObject({ daily_mark: "2026-09-16", empty_periods: [] });
    expect(present(root, [late])).toEqual([false]);
  });

  test("a month file that cannot be read refuses the re-open, keeps every file and leaves the cap to the new days", async () => {
    const root = await closedAugust(["2026-08-05"], { dailyMark: "2026-09-17" });
    await writeFile(at(root, MONTH_FILE), "not a ledger file\n");
    const late = await fileRecord(root, "2026-08-25");

    const { pass, events } = await wake(root, { max_periods_per_run: 1 }, TODAY);

    expect(pass).toMatchObject({ stopped_because: "deferred", resume_from: "2026-08", fault: "packed-file-unreadable" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ step: "reopen-months", period: "2026-08" });
    expect(pass.recovered).toEqual([]);
    expect(pass.periods).toMatchObject({ daily_mark: "2026-09-18", empty_periods: ["2026-09-18"] });
    expect(await readFile(at(root, MONTH_FILE), "utf8")).toBe("not a ledger file\n");
    expect(present(root, [late])).toEqual([true]);
  });

  test("a month file that is gone refuses the re-open as file missing, and nothing is rebuilt from the late file", async () => {
    const root = await closedAugust(["2026-08-05"]);
    await rm(at(root, MONTH_FILE));
    const late = await fileRecord(root, "2026-08-25");

    const { pass, events } = await wake(root, {}, TODAY);

    expect(pass).toMatchObject({ stopped_because: "deferred", resume_from: "2026-08", fault: "packed-file-unreadable" });
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ step: "reopen-months", ledger_fault: "file-missing" });
    expect(present(root, [late, MONTH_FILE])).toEqual([true, false]);
  });
});
