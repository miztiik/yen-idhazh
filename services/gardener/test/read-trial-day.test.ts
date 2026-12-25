/** Which day does a file under a trial root record, and which paths record none? */
import { describe, expect, test } from "bun:test";
import { trialDayOf } from "../src/read-trial-day";

describe("a trial file is dated by the first date its path below the root spells", () => {
  test.each<[string, string]>([
    ["a day file", "2026/06/12.csv"],
    ["a trace in a day folder", "2026/06/12/40000000001-00.jsonl"],
    ["a trace named for its ledger", "2026/06/12/seen.jsonl"],
    ["a segment named for its day", "segments/item-health/2026-06-12-1-1-work-0.csv"],
  ])("%s", (_label, path) => {
    expect(trialDayOf(path)).toBe("2026-06-12");
  });

  test("the first date wins, and a date after it never rescues one before it", () => {
    expect(trialDayOf("2026/06/12/2026/07/01/x.jsonl")).toBe("2026-06-12");
    expect(trialDayOf("2026/13/05/2026/06/12/x.jsonl")).toBeNull();
  });

  test.each<[string, string, string]>([
    ["a month head takes the last day of its month", "item-health/2027-07.csv", "2027-07-31"],
    ["a month head of a leap February", "2028-02.csv", "2028-02-29"],
    ["a month head of a short month", "2027-04.csv", "2027-04-30"],
  ])("%s", (_label, path, day) => {
    expect(trialDayOf(path)).toBe(day);
  });
});

describe("a path that spells no real day or month is kept, never dated by arithmetic", () => {
  test.each([
    ["a name with no date", "notes.txt"],
    ["a day that is no calendar day", "2026/02/30/x.jsonl"],
    ["a month that is no month, with a day", "2026/13/05/x.jsonl"],
    ["a month head whose month is 13", "2026-13.csv"],
    ["a month head whose month is 00", "2026-00.csv"],
    ["an execution number that looks like a year and a month", "40000000001-00.jsonl"],
    ["a year 0000", "0000/06/12/x.jsonl"],
    ["a day written with another script's numerals", "\u0662\u0660\u0662\u0666/06/12/x.jsonl"],
  ])("%s", (_label, path) => {
    expect(trialDayOf(path)).toBeNull();
  });

  test("the last month the calendar has is dated, where a calendar built on year plus one would fail", () => {
    expect(trialDayOf("9999-12.csv")).toBe("9999-12-31");
  });
});
