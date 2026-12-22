/** Does each raw day at or below the daily mark re-open its month, get taken again or be refused, as the monthly index and the marks say? */
import { describe, expect, test } from "bun:test";
import { classifyRawDays } from "../src/classify-raw-days";
import type { PeriodMarks } from "../src/work-out-marks";

const marks = (daily: string | null, monthly: string | null, yearly: string | null = null): PeriodMarks => ({ daily, monthly, yearly });

const classify = (rawDays: string[], held: { marks: PeriodMarks; monthly?: string[]; yearly?: string[] }) => classifyRawDays({
  rawDays, marks: held.marks, monthlyEntries: new Set(held.monthly ?? []), yearlyEntries: new Set(held.yearly ?? []),
});

describe("a raw day at or below the daily mark", () => {
  test("in a closed month re-opens the month, once however many days landed in it", () => {
    const found = classify(["2026-08-15", "2026-08-20", "2026-09-02"], { marks: marks("2026-10-18", "2026-09"), monthly: ["2026-08", "2026-09"] });

    expect(found).toEqual({ reopen: ["2026-08", "2026-09"], refused: [], again: [] });
  });

  test("in a month the monthly mark is past that no entry names is refused: it never closed, or was dropped", () => {
    const found = classify(["2026-07-10"], { marks: marks("2026-10-18", "2026-08"), monthly: ["2026-08"] });

    expect(found).toEqual({ reopen: [], refused: ["2026-07-10"], again: [] });
  });

  test("in a month inside a packed year is refused, though the monthly index still names the month", () => {
    const found = classify(["2026-05-04"], { marks: marks("2027-03-01", "2027-01", "2026"), monthly: ["2026-05", "2027-01"], yearly: ["2026"] });

    expect(found).toEqual({ reopen: [], refused: ["2026-05-04"], again: [] });
  });

  test("in a month that has not closed is taken again, whether or not the monthly mark exists", () => {
    expect(classify(["2026-08-20"], { marks: marks("2026-10-18", null) })).toEqual({ reopen: [], refused: [], again: ["2026-08-20"] });
    expect(classify(["2026-10-05"], { marks: marks("2026-10-18", "2026-09"), monthly: ["2026-09"] })).toEqual({ reopen: [], refused: [], again: ["2026-10-05"] });
  });

  test("in a month the monthly mark stands on that the index no longer names is refused, not taken again", () => {
    expect(classify(["2026-09-01"], { marks: marks("2026-10-18", "2026-09") })).toEqual({ reopen: [], refused: ["2026-09-01"], again: [] });
  });

  test("above the daily mark is a new day, which the choice names, and with no daily mark none is sorted", () => {
    expect(classify(["2026-10-19", "2026-10-25"], { marks: marks("2026-10-18", "2026-09") })).toEqual({ reopen: [], refused: [], again: [] });
    expect(classify(["2026-08-20"], { marks: marks(null, null) })).toEqual({ reopen: [], refused: [], again: [] });
  });

  test("on the daily mark itself is sorted, and the day after it is not", () => {
    const found = classify(["2026-10-18", "2026-10-19"], { marks: marks("2026-10-18", "2026-09") });

    expect(found.again).toEqual(["2026-10-18"]);
  });
});

describe("a pass's raw days, as a late re-run leaves them", () => {
  test("keep their order within each class, and re-open months in the order their first day was met", () => {
    const rawDays = ["2026-07-10", "2026-08-15", "2026-09-30", "2026-10-02", "2026-10-03", "2026-08-16"];
    const found = classify(rawDays, { marks: marks("2026-10-18", "2026-09"), monthly: ["2026-08", "2026-09"] });

    expect(found).toEqual({ reopen: ["2026-08", "2026-09"], refused: ["2026-07-10"], again: ["2026-10-02", "2026-10-03"] });
  });

  test("with a late day in each of the three states sort each into its own", () => {
    const found = classify(["2026-06-30", "2026-08-15", "2026-10-10"], { marks: marks("2026-10-18", "2026-09"), monthly: ["2026-08", "2026-09"] });

    expect(found).toEqual({ reopen: ["2026-08"], refused: ["2026-06-30"], again: ["2026-10-10"] });
  });
});
