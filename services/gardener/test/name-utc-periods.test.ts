/** Does period arithmetic name only real UTC days and months, and count across month and year ends the way the pruning rules expect? */
import { describe, expect, test } from "bun:test";
import {
  addUtcDays, dayBounds, daysBetween, daysFromTo, daysInMonth, daysOfMonth, isMonthStem, isUtcDay, isYearStamp, monthsBefore, monthsBetween,
  monthsOfYear, oldestMonthKept, shiftMonth, shiftYear, startOfUtcDay, utcDayOf,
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

  test("a day starts at 00:00 UTC on it, and a stamp that is no day has no start", () => {
    expect(startOfUtcDay("2028-02-29").toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(() => startOfUtcDay("2026-02-29")).toThrow("YYYY-MM-DD");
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

describe("moving a period by whole months or years", () => {
  // The expected months are what the Python `shift` answers for the same arguments.
  test.each([
    ["2026-01", -1, "2025-12"], ["2026-12", 1, "2027-01"], ["2026-09", 0, "2026-09"], ["2026-09", 14, "2027-11"],
    ["2026-09", -45, "2022-12"], ["2028-02", 12, "2029-02"], ["2027-01", -13, "2025-12"], ["0001-02", -1, "0001-01"], ["9999-11", 1, "9999-12"],
  ])("the month %s moved by %i is %s", (month, count, moved) => {
    expect(shiftMonth(month, count)).toBe(moved);
  });

  test("a month that is not a month, a shift that is not whole and a result off the calendar are refused", () => {
    expect(() => shiftMonth("2026-13", 1)).toThrow("real YYYY-MM");
    expect(() => shiftMonth("2026-09", 1.5)).toThrow("whole number");
    expect(() => shiftMonth("0001-01", -1)).toThrow("month of a year from 1");
    expect(() => shiftMonth("9999-12", 1)).toThrow("month of a year from 1");
  });

  test.each([["2026", 1, "2027"], ["2026", -1, "2025"], ["2026", 7, "2033"], ["0002", -1, "0001"], ["2026", 0, "2026"]])(
    "the year %s moved by %i is %s", (year, count, moved) => {
      expect(shiftYear(year, count)).toBe(moved);
    },
  );

  test("a year that is not a year and a result outside 1 to 9999 are refused", () => {
    expect(() => shiftYear("26", 1)).toThrow("real YYYY");
    expect(() => shiftYear("0001", -1)).toThrow("1 to 9999");
    expect(() => shiftYear("9999", 1)).toThrow("1 to 9999");
  });
});

describe("naming every day or month a period holds", () => {
  test("a month holds each of its days in order, and a leap February holds 29", () => {
    expect(daysOfMonth("2028-02").slice(-3)).toEqual(["2028-02-27", "2028-02-28", "2028-02-29"]);
    expect([daysOfMonth("2026-02"), daysOfMonth("1900-02"), daysOfMonth("2000-02"), daysOfMonth("2026-12"), daysOfMonth("2026-04")].map(days => days.length))
      .toEqual([28, 28, 29, 31, 30]);
    expect(daysOfMonth("2026-09").slice(0, 2)).toEqual(["2026-09-01", "2026-09-02"]);
    expect(() => daysOfMonth("2026-00")).toThrow("real YYYY-MM");
  });

  test("a year holds its twelve months, January to December", () => {
    const months = monthsOfYear("2026");

    expect([months[0], months[11], months.length]).toEqual(["2026-01", "2026-12", 12]);
    expect(() => monthsOfYear("2026-01")).toThrow("real YYYY");
  });

  test("the days from one named day to another are inclusive and cross month and year ends", () => {
    expect(daysFromTo("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(daysFromTo("2026-09-03", "2026-09-03")).toEqual(["2026-09-03"]);
    expect(daysFromTo("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
  });

  test("a last day before the first names none, and a day that is no day is refused", () => {
    expect(daysFromTo("2026-09-04", "2026-09-03")).toEqual([]);
    expect(daysFromTo("2026-09-05", "2026-09-03")).toEqual([]);
    expect(() => daysFromTo("2026-02-30", "2026-03-02")).toThrow("YYYY-MM-DD");
  });
});
