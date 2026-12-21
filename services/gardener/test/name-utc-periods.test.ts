/** Does period arithmetic name only real UTC days and months, and count across month and year ends the way the pruning rules expect? */
import { describe, expect, test } from "bun:test";
import {
  addUtcDays, dayBounds, daysBetween, daysInMonth, isMonthStem, isUtcDay, isYearStamp, monthsBefore, monthsBetween, oldestMonthKept,
  utcDayOf,
} from "../src/name-utc-periods";

describe("which text names a period", () => {
  test.each([
    ["2026-09-24", true], ["2028-02-29", true], ["2026-02-29", false], ["2026-13-01", false], ["2026-09-31", false],
    ["2026-8-4", false], ["20260804", false], ["yesterday", false], ["0000-01-01", false], ["2026-09-24\n", false],
    ["\u0662\u0660\u0662\u0666-\u0660\u0669-\u0662\u0664", false],
  ])("the day %j is %p", (text, real) => {
    expect(isUtcDay(text)).toBe(real);
  });

  test.each([
    ["2025-01", true], ["2025-12", true], ["2025-13", false], ["2025-00", false], ["0000-01", false], ["2025-1", false],
    ["\u0662\u0660\u0662\u0665-\u0660\u0661", false],
  ])("the month %j is %p", (text, real) => {
    expect(isMonthStem(text)).toBe(real);
  });

  test("a year is four ASCII digits of a year from 1", () => {
    expect([isYearStamp("2026"), isYearStamp("0000"), isYearStamp("26"), isYearStamp("20260")]).toEqual([true, false, false, false]);
  });
});

describe("counting days", () => {
  test("a day moves across month and year ends and back", () => {
    expect(addUtcDays("2026-07-31", 1)).toBe("2026-08-01");
    expect(addUtcDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addUtcDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addUtcDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(daysBetween("2026-07-29", "2026-08-04")).toBe(6);
    expect(daysBetween("2026-08-04", "2026-07-29")).toBe(-6);
  });

  test("an instant is counted by the UTC day it falls in", () => {
    expect(utcDayOf(new Date("2026-09-26T05:29:59+05:30"))).toBe("2026-09-25");
    expect(() => utcDayOf(new Date("not a date"))).toThrow();
  });

  test("a stamp that is no day is refused", () => {
    expect(() => addUtcDays("2026-8-4", 1)).toThrow("YYYY-MM-DD");
  });
});

describe("counting months", () => {
  test.each([[28, 2026, "02"], [29, 2028, "02"], [30, 2026, "04"], [31, 2026, "12"], [29, 2000, "02"], [28, 1900, "02"]])(
    "%i days in %i-%s", (days, year, month) => {
      expect(daysInMonth(`${year}-${month}`)).toBe(days);
    },
  );

  test("13 months keeps a whole year of complete months plus the one being written", () => {
    expect(oldestMonthKept("2026-08-17", 13)).toBe("2025-08");
    expect(oldestMonthKept("2026-01-01", 1)).toBe("2026-01");
    expect(oldestMonthKept("2026-02-01", 3)).toBe("2025-12");
  });

  test("keeping fewer than one month is refused", () => {
    expect(() => oldestMonthKept("2026-08-17", 0)).toThrow("fewer than one month");
  });

  test("a range names every month from the first to the last, across a year end", () => {
    expect(monthsBetween("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsBetween("2026-05", "2026-05")).toEqual(["2026-05"]);
    expect(() => monthsBetween("2026-06", "2026-05")).toThrow("starts after it ends");
    expect(() => monthsBetween("2026-13", "2026-14")).toThrow("real YYYY-MM");
  });

  test("the months before a boundary are the ones just behind it", () => {
    expect(monthsBefore("2026-02", 3)).toEqual(["2025-11", "2025-12", "2026-01"]);
    expect(() => monthsBefore("2026-02", 0)).toThrow("at least one");
  });

  test("the days a month range spans run from the first of the first to the last of the last", () => {
    expect(dayBounds("2026-01", "2026-02")).toEqual(["2026-01-01", "2026-02-28"]);
    expect(dayBounds("2028-02", "2028-02")).toEqual(["2028-02-01", "2028-02-29"]);
  });
});
