/** Does an absent index look for the files of exactly the periods a compaction could have packed it from, and never from before the first year a ledger held? */
import { describe, expect, test } from "bun:test";
import { pickDays, pickMonths, pickYears } from "../src/plan-index-rebuild";
import { monthsBetween } from "../src/name-utc-periods";
import type { PeriodMarks } from "../src/work-out-marks";
import { PACKS_YEARS, buildCompactionPolicy } from "./build-compaction-policy";

const FIRST_YEAR = "2026";
const NO_MARKS: PeriodMarks = { daily: null, monthly: null, yearly: null };

const years = (today: string, changes: Record<string, unknown> = PACKS_YEARS, firstLedgerYear = FIRST_YEAR) =>
  pickYears({ policy: buildCompactionPolicy(changes), today, firstLedgerYear });

const months = (today: string, marks = NO_MARKS, changes: Record<string, unknown> = {}, firstLedgerYear = FIRST_YEAR) =>
  pickMonths({ policy: buildCompactionPolicy(changes), today, firstLedgerYear, marks });

const days = (today: string, marks = NO_MARKS, operatorRange: [string, string] | null = null, changes: Record<string, unknown> = {}, firstLedgerYear = FIRST_YEAR) =>
  pickDays({ policy: buildCompactionPolicy(changes), today, firstLedgerYear, marks, operatorRange });

describe("the years an absent yearly index is rebuilt from", () => {
  test("run from the first ledger year to the newest old enough to pack: 2027 ended 63 days before 4 March 2028", () => {
    expect(years("2028-03-04")).toEqual(["2026", "2027"]);
    expect(years("2028-03-03")).toEqual(["2026"]);
  });

  test("are none when the declaration packs no year", () => {
    expect(years("2030-01-01", {})).toEqual([]);
  });

  test("are none while no year is old enough to have been packed, and never start before the first ledger year", () => {
    expect(years("2027-03-04")).toEqual([]);
    expect(years("2028-03-04", PACKS_YEARS, "2027")).toEqual(["2027"]);
    expect(years("2028-03-04", PACKS_YEARS, "2028")).toEqual([]);
  });

  test("refuse a first ledger year that is not a year", () => {
    expect(() => years("2028-03-04", PACKS_YEARS, "26")).toThrow("YYYY");
  });
});

describe("the months an absent monthly index is rebuilt from", () => {
  // On 16 December 2027 the newest month old enough to close is October 2027. A served declaration keeps every month,
  // so the months start at the first ledger year, or at the January after the newest packed year, whatever the
  // deletes of a window would have been (the Python cases for a live window are not decisions this build makes).
  test.each<[string, string | null, string, Record<string, unknown>]>([
    ["kept for ever", null, "2026-01", {}],
    ["with a window that only reports", null, "2026-01", { month_deletes_dry_run: true }],
    ["in a whole dry run", null, "2026-01", { dry_run: true }],
    ["kept for ever, after a packed year", "2026", "2027-01", PACKS_YEARS],
    ["kept for ever and packing years, with none packed", null, "2026-01", PACKS_YEARS],
  ])("%s", (_label, yearlyMark, first, changes) => {
    expect(months("2027-12-16", { ...NO_MARKS, yearly: yearlyMark }, changes)).toEqual(monthsBetween(first, "2027-10"));
  });

  test("start no earlier than the first ledger year", () => {
    expect(months("2027-12-16", { ...NO_MARKS, yearly: "2020" })[0]).toBe("2026-01");
    expect(months("2027-12-16", NO_MARKS, {}, "2027")[0]).toBe("2027-01");
  });

  test("are none when the first month is after the newest one old enough to close", () => {
    expect(months("2026-02-20")).toEqual([]);
    expect(months("2027-12-16", { ...NO_MARKS, yearly: "2027" })).toEqual([]);
  });

  test("start at the first ledger year's January on the 45th day after it ends, and not the day before", () => {
    expect(months("2026-03-17")).toEqual([]);
    expect(months("2026-03-18")).toEqual(["2026-01"]);
  });
});

describe("the days an absent daily index is rebuilt from", () => {
  test("run from the month after the monthly mark to the newest due day", () => {
    const found = days("2026-10-04", { ...NO_MARKS, monthly: "2026-08" });

    expect([found[0], found.at(-1), found.length]).toEqual(["2026-09-01", "2026-10-02", 32]);
  });

  test.each<[string, [string, string] | null, string]>([
    ["with no range start at the first run's look-back", null, "2026-08-01"],
    ["with a range further back start at its first month, and never narrow the look-back", ["2026-05", "2026-05"], "2026-05-01"],
    ["with a range inside the look-back start at the look-back", ["2026-09", "2026-09"], "2026-08-01"],
  ])("with no monthly mark the days %s", (_label, operatorRange, first) => {
    const found = days("2026-10-04", NO_MARKS, operatorRange, { lookback: 2 });

    expect([found[0], found.at(-1)]).toEqual([first, "2026-10-02"]);
  });

  test("the look-back is the declaration's, two months when it names none", () => {
    expect(days("2026-10-04", NO_MARKS)[0]).toBe("2026-08-01");
    expect(days("2026-10-04", NO_MARKS, null, { lookback: 4 })[0]).toBe("2026-06-01");
  });

  test("no day is looked at from before the first ledger year", () => {
    const found = days("2026-01-10", NO_MARKS, null, { lookback: 2 });

    expect([found[0], found.at(-1)]).toEqual(["2026-01-01", "2026-01-08"]);
    expect(days("2026-01-10", NO_MARKS, ["2025-05", "2025-05"])[0]).toBe("2026-01-01");
  });

  test("are none when the month after the monthly mark is after the newest due day's month", () => {
    expect(days("2026-10-04", { ...NO_MARKS, monthly: "2026-10" })).toEqual([]);
  });

  test("end at the newest due day inside its month, across a month and a leap year end", () => {
    const found = days("2028-03-02", { ...NO_MARKS, monthly: "2028-01" });

    expect([found[0], found.at(-1), found.length]).toEqual(["2028-02-01", "2028-02-29", 29]);
  });
});
