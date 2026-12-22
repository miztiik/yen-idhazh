/** Which days does a task that keeps a tree of day folders look inside, and which ranges may a person name? */
import { describe, expect, test } from "bun:test";
import { TaskInputError } from "../src/declare-task-errors";
import { chooseBacklogDays, daysBefore } from "../src/choose-backlog-days";

const SUBJECT = "a backlog range";
const choose = (changes: Partial<Parameters<typeof chooseBacklogDays>[0]>) => chooseBacklogDays({
  range: null, firstKept: "2026-10-21", lookbackPeriods: 7, subject: SUBJECT, ...changes,
});

describe("the days before a boundary", () => {
  test("are the given number of days, the oldest first, across a month and a year boundary", () => {
    expect(daysBefore("2027-01-02", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });

  test.each([0, -1, 1.5])("a lookback of %p is refused", lookback => {
    expect(() => daysBefore("2026-10-21", lookback)).toThrow(TaskInputError);
  });
});

describe("a scheduled pass with no range looks back over a week of days and the day before the boundary", () => {
  test("eight days for a lookback of seven, ending the day before the first kept day", () => {
    const days = choose({});

    expect([days.length, days[0], days.at(-1)]).toEqual([8, "2026-10-13", "2026-10-20"]);
  });

  test("none at all when the window keeps every day", () => {
    expect(choose({ firstKept: null })).toEqual([]);
  });
});

describe("a range a person named is held to what a backlog pass may name", () => {
  test("every day of it, oldest first, when it ends before the first kept day", () => {
    expect(choose({ range: ["2026-10-18", "2026-10-20"] })).toEqual(["2026-10-18", "2026-10-19", "2026-10-20"]);
  });

  test.each<[string, Partial<Parameters<typeof chooseBacklogDays>[0]>, string]>([
    ["ends in the wrong order", { range: ["2026-10-20", "2026-10-18"] }, "a backlog range starts after it ends"],
    ["reaches the first kept day", { range: ["2026-10-18", "2026-10-21"] }, "a backlog range must end before the kept-day boundary"],
    ["passes it", { range: ["2026-10-18", "2026-11-30"] }, "a backlog range must end before the kept-day boundary"],
    ["names a window that keeps every day, which has no boundary to end before", { range: ["2026-10-18", "2026-10-20"], firstKept: null }, "a backlog range must end before the kept-day boundary"],
    ["names months, which a tree of days cannot be asked about", { range: ["2026-08", "2026-09"] }, "a backlog range names its ends as YYYY-MM-DD days"],
    ["names a day that is no calendar day", { range: ["2026-02-30", "2026-03-01"] }, "a backlog range names its ends as YYYY-MM-DD days"],
  ])("a range that %s is refused", (_label, changes, message) => {
    expect(() => choose(changes)).toThrow(new TaskInputError(message));
  });
});
