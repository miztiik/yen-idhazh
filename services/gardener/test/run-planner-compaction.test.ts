/** Does the compaction of the planner ledgers pack days, close and reopen months and pack years as their rows arrive? */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { PlannerLedgerNameSchema } from "@idhazh/common-contracts";
import { monthsBetween } from "../src/name-utc-periods";
import { removeCheckouts } from "./make-checkout";
import { plannerPathOf, plantOlderFeedHealth, plantPlannerRow, readPlannerIndex, wakePlanner, writePlannerIndexes } from "./plant-planner-ledger";
import { dataOf } from "./record-gardener-events";
import { at, emptyPeriod, makeCompactionCheckout, packedPeriod } from "./wake-compaction";

afterEach(removeCheckouts);

const monthRows = async (root: string) =>
  (await readPlannerIndex(root, "plan-runs", "monthly")).entries.map(entry => [entry.covers, entry.rows]);
const yearRows = async (root: string) =>
  (await readPlannerIndex(root, "plan-runs", "yearly")).entries.map(entry => [entry.covers, entry.rows]);

describe("the planner ledgers", () => {
  test.each(PlannerLedgerNameSchema.options)("%s: a raw day is packed into a day file and the raw file is deleted", async ledger => {
    const root = await makeCompactionCheckout();
    const raw = await plantPlannerRow(root, ledger, "2026-10-21");

    const { pass } = await wakePlanner(root, ledger, { today: "2026-10-23" });

    const packed = await plannerPathOf(root, ledger, "daily", "2026-10-21");
    expect([pass.fault, pass.taken, pass.written.includes(packed)]).toEqual([null, [raw], true]);
    expect((await readFile(at(root, packed))).subarray(0, 4).toString("ascii")).toBe("PAR1");
    expect(existsSync(at(root, raw))).toBe(false);
    expect((await readPlannerIndex(root, ledger, "daily")).entries).toMatchObject([{ covers: "2026-10-21", rows: 1 }]);
  });

  // The ledger starts late in its year, so the wakes that carry it to a packed year take as few days as they can.
  test("a month closes, a late row reopens it, its year is packed and a later late row is packed into the year", async () => {
    const root = await makeCompactionCheckout();
    const wake = (today: string, range: [string, string] | null = null) =>
      wakePlanner(root, "plan-runs", { today, operator_range: range }, { monthly_keep_days: 93 });
    await plantPlannerRow(root, "plan-runs", "2026-12-21");

    expect((await wake("2027-01-02")).pass.periods).toMatchObject({ days_packed: ["2026-12-21"], daily_mark: "2026-12-31" });
    expect((await wake("2027-02-15")).pass.periods).toMatchObject({ months_closed: ["2026-12"], monthly_mark: "2026-12" });

    const lateInMonth = await plantPlannerRow(root, "plan-runs", "2026-12-05", 2);
    const reopened = await wake("2027-02-16", ["2026-12", "2026-12"]);
    expect([reopened.pass.fault, reopened.pass.recovered]).toEqual([null, [{ note: "reopened-month", subject: "2026-12" }]]);
    expect([await monthRows(root), existsSync(at(root, lateInMonth))]).toEqual([[["2026-12", 2]], false]);

    await wake("2027-03-20");
    const packed = await wake("2027-04-05");
    expect(packed.pass.periods).toMatchObject({ years_packed: ["2026"], yearly_mark: "2026" });
    expect([await monthRows(root), await yearRows(root)]).toEqual([[], [["2026", 2]]]);

    const lateInYear = await plantPlannerRow(root, "plan-runs", "2026-12-07", 3);
    const repacked = await wake("2027-04-06", ["2026-12", "2026-12"]);
    expect([repacked.pass.fault, repacked.pass.recovered]).toEqual([null, []]);
    expect([await yearRows(root), existsSync(at(root, lateInYear))]).toEqual([[["2026", 3]], false]);
  }, 60_000);

  // A raw file of a period the same wake packs is still listed, staged for deletion, when the day step plans.
  test("the wake that closes a month with a raw day in it does not take that month a second time", async () => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs", { daily: [emptyPeriod("2026-10-31")] });
    const raw = await plantPlannerRow(root, "plan-runs", "2026-10-21");

    const { pass, events } = await wakePlanner(root, "plan-runs", { today: "2026-12-20" });

    expect([pass.fault, pass.recovered, events.filter(event => event.type === "gardener_period_refused")]).toEqual([null, [], []]);
    expect([await monthRows(root), existsSync(at(root, raw))]).toEqual([[["2026-10", 1]], false]);
  });

  test("the wake that packs a year with a raw day in it does not take that year a second time", async () => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs", { monthly: monthsBetween("2026-01", "2027-01").map(emptyPeriod) });
    const raw = await plantPlannerRow(root, "plan-runs", "2026-10-05");

    const { pass, events } = await wakePlanner(root, "plan-runs", { today: "2027-04-05" }, { monthly_keep_days: 93 });

    expect([pass.fault, pass.recovered, events.filter(event => event.type === "gardener_period_refused")]).toEqual([null, [], []]);
    expect([await yearRows(root), existsSync(at(root, raw))]).toEqual([[["2026", 1]], false]);
  });
});

describe("raw planner files of an older row version", () => {
  test("stay where they are while their days are recorded, and never make those days wait again", async () => {
    const root = await makeCompactionCheckout();
    const older = [await plantOlderFeedHealth(root, "2026-10-21"), await plantOlderFeedHealth(root, "2026-10-22")];
    const current = await plantPlannerRow(root, "feed-health-state", "2026-10-22");

    const { pass } = await wakePlanner(root, "feed-health-state", { today: "2026-10-24" });

    expect([pass.fault, older.every(path => existsSync(at(root, path))), existsSync(at(root, current))]).toEqual([null, true, false]);
    const index = await readPlannerIndex(root, "feed-health-state", "daily");
    expect(index.coverage).toEqual([{ covers: "2026-10-21", state: "empty", lost_days: [], set_aside: 1 }]);
    expect(index.entries).toMatchObject([{ covers: "2026-10-22", rows: 1, set_aside: 1 }]);

    await plantPlannerRow(root, "feed-health-state", "2026-10-23");
    const next = await wakePlanner(root, "feed-health-state", { today: "2026-10-25" }, { max_periods_per_run: 1 });

    expect(next.pass.periods).toMatchObject({ days_packed: ["2026-10-23"] });
  });
});

describe("a planner compaction that stops short", () => {
  test("stops where the choice's cap runs out, and takes that day at the next wake", async () => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs", { daily: [emptyPeriod("2026-10-18")] });
    const raw = await plantPlannerRow(root, "plan-runs", "2026-10-21");
    const wake = (today: string) => wakePlanner(root, "plan-runs", { today }, { max_periods_per_run: 2 });

    const { pass } = await wake("2026-10-24");
    expect([pass.stopped_because, pass.resume_from, existsSync(at(root, raw))]).toEqual(["ceiling", "2026-10-21", true]);

    expect((await wake("2026-10-25")).pass.periods).toMatchObject({ days_packed: ["2026-10-21"] });
    expect(existsSync(at(root, raw))).toBe(false);
  });

  test("counts the days it takes again against the cap", async () => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs", { daily: [emptyPeriod("2026-10-18")] });
    await plantPlannerRow(root, "plan-runs", "2026-10-18");

    const { pass } = await wakePlanner(root, "plan-runs", { today: "2026-10-24" }, { max_periods_per_run: 2 });

    expect([pass.stopped_because, pass.resume_from]).toEqual(["ceiling", "2026-10-20"]);
    expect(pass.periods).toMatchObject({ days_retaken: ["2026-10-18"], daily_mark: "2026-10-19" });
  });

  test("packs the oldest files of a day first and takes the rest at the next wake", async () => {
    const root = await makeCompactionCheckout();
    const first = await plantPlannerRow(root, "plan-runs", "2026-10-21", 1);
    const second = await plantPlannerRow(root, "plan-runs", "2026-10-21", 2);
    const wake = () => wakePlanner(root, "plan-runs", { today: "2026-10-23" }, { max_raw_files_per_period: 1 });

    const { pass } = await wake();
    expect([pass.stopped_because, pass.recovered]).toEqual(["ceiling", [{ note: "carried-over", subject: "2026-10-21" }]]);
    expect([first, second].filter(path => existsSync(at(root, path)))).toHaveLength(1);

    await wake();
    expect((await readPlannerIndex(root, "plan-runs", "daily")).entries).toMatchObject([{ covers: "2026-10-21", rows: 2 }]);
    expect([first, second].filter(path => existsSync(at(root, path)))).toEqual([]);
  });

  test("carries a lost day into the month that closes over it", async () => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs", { daily: [{ ...emptyPeriod("2026-09-05"), state: "lost" }, emptyPeriod("2026-09-30")] });

    await wakePlanner(root, "plan-runs", { today: "2026-11-15" });

    expect((await readPlannerIndex(root, "plan-runs", "monthly")).coverage)
      .toEqual([{ covers: "2026-09", state: "empty", lost_days: ["2026-09-05"], set_aside: 0 }]);
  });

  test("closes no month while a day file its index names is gone", async () => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs", { daily: [packedPeriod("2026-10-18", 32), emptyPeriod("2026-10-31")] });

    const { pass, events } = await wakePlanner(root, "plan-runs", { today: "2026-12-20" });

    expect(pass.fault).toBe("packed-file-unreadable");
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ step: "close-months", period: "2026-10", ledger_fault: "file-missing" });
    expect((await readPlannerIndex(root, "plan-runs", "monthly")).entries).toEqual([]);
  });

  test.each(["alone", "beside a Parquet file"])("refuses a day while a JSON month file %s already covers it", async beside => {
    const root = await makeCompactionCheckout();
    await writePlannerIndexes(root, "plan-runs");
    const raw = await plantPlannerRow(root, "plan-runs", "2026-10-21");
    const parquet = at(root, await plannerPathOf(root, "plan-runs", "monthly", "2026-10"));
    await mkdir(dirname(parquet), { recursive: true });
    await writeFile(parquet.replace(/\.parquet$/, ".json"), "{}");
    if (beside !== "alone") await writeFile(parquet, "not a ledger file");

    const { pass, events } = await wakePlanner(root, "plan-runs", { today: "2026-10-23" });

    expect([pass.fault, existsSync(at(root, raw))]).toEqual(["packed-file-unreadable", true]);
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({ step: "pack-days", period: "2026-10-21", reason: "unsupported-member" });
    expect((await readPlannerIndex(root, "plan-runs", "daily")).entries).toEqual([]);
  });

  test("fails on a compact file under an absent index, since a planner index is never rebuilt from its files", async () => {
    const root = await makeCompactionCheckout();
    const packed = at(root, await plannerPathOf(root, "plan-runs", "daily", "2026-10-21"));
    await mkdir(dirname(packed), { recursive: true });
    await writeFile(packed, "not a ledger file");

    await expect(wakePlanner(root, "plan-runs", { today: "2026-10-23" })).rejects.toThrow("is never rebuilt from its files");
  });
});
