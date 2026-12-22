/** Is each mark the newest period its index or a coarser one covers, so that a ledger resumes the period after the last one it packed? */
import { describe, expect, test } from "bun:test";
import { workOutMarks } from "../src/work-out-marks";

const marksOf = (daily: string[], monthly: string[], yearly: string[], expiredThrough: string | null = null) =>
  workOutMarks({ daily, monthly, yearly }, expiredThrough);

describe("how far each period is packed", () => {
  // The first seven rows are the cases of the Python `work_out_marks` test.
  test.each<[string, string[], string[], string[], [string | null, string | null, string | null]]>([
    ["nothing is indexed", [], [], [], [null, null, null]],
    ["days alone", ["2026-09-01", "2026-09-02"], [], [], ["2026-09-02", null, null]],
    ["days after a closed month", ["2026-09-01", "2026-09-02"], ["2026-08"], [], ["2026-09-02", "2026-08", null]],
    ["a closed month and no day after it", [], ["2026-08", "2026-09"], [], ["2026-09-30", "2026-09", null]],
    ["a leap February", [], ["2028-02"], [], ["2028-02-29", "2028-02", null]],
    ["a packed year and nothing after it", [], [], ["2025"], ["2025-12-31", "2025-12", "2025"]],
    ["a year, then a month, then a day", ["2026-02-03"], ["2026-01"], ["2025"], ["2026-02-03", "2026-01", "2025"]],
    ["a day older than the month that is closed", ["2026-01-05"], ["2026-03"], [], ["2026-03-31", "2026-03", null]],
    ["a month older than the year that is packed", [], ["2025-06"], ["2025", "2026"], ["2026-12-31", "2026-12", "2026"]],
    ["a December and a 31-day month", [], ["2026-12"], [], ["2026-12-31", "2026-12", null]],
    ["a 30-day month", [], ["2026-04"], [], ["2026-04-30", "2026-04", null]],
  ])("%s", (_label, daily, monthly, yearly, [dailyMark, monthlyMark, yearlyMark]) => {
    expect(marksOf(daily, monthly, yearly)).toEqual({ daily: dailyMark, monthly: monthlyMark, yearly: yearlyMark });
  });

  test("a year the expiry reached keeps the yearly mark when no entry names it, and carries the finer marks to its end", () => {
    expect(marksOf([], [], [], "2026")).toEqual({ daily: "2026-12-31", monthly: "2026-12", yearly: "2026" });
  });

  test("the newer of the newest year named and the year expired is the yearly mark", () => {
    expect(marksOf([], [], ["2027"], "2026").yearly).toBe("2027");
    expect(marksOf([], [], ["2025"], "2026").yearly).toBe("2026");
  });

  test("an index may be handed over as a set or the keys of a map, and not only as a list", () => {
    const covers = { daily: new Set(["2026-09-02"]), monthly: new Map([["2026-08", 1]]).keys(), yearly: [] };

    expect(workOutMarks(covers)).toEqual({ daily: "2026-09-02", monthly: "2026-08", yearly: null });
  });

  test("a month that is no month is refused rather than read as a mark", () => {
    expect(() => marksOf([], ["2026-13"], [])).toThrow("real YYYY-MM");
  });
});
