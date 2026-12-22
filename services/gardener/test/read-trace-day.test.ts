/** Which day does a committed trace's path name, and which paths are no trace's? */
import { describe, expect, test } from "bun:test";
import { traceDayOf } from "../src/read-trace-day";

const TREE = "state/traces";

describe("a trace's day is read from its three folders", () => {
  test("the path a run writes gives back the run's own day", () => {
    expect(traceDayOf(`${TREE}/2026/08/21/2026-08-21-1-1-work-00.jsonl`, TREE)).toBe("2026-08-21");
  });

  test("the file name says nothing of the day", () => {
    expect(traceDayOf(`${TREE}/2026/08/21/anything-at-all.jsonl`, TREE)).toBe("2026-08-21");
  });
});

describe("a path that is not a trace reads as no day, so it is left alone", () => {
  test.each([
    ["a day folder that is no day", `${TREE}/2026/08/notaday/a-1-work-00.jsonl`],
    ["a file where a day folder belongs", `${TREE}/2026/08.jsonl`],
    ["a path outside the tree", "elsewhere.jsonl"],
    ["a folder that only starts like the tree", "state/traces-extra/2026/08/21/a.jsonl"],
    ["another depth", `${TREE}/2026/08/21/more/a.jsonl`],
    ["a day that is no calendar day", `${TREE}/2026/02/30/a.jsonl`],
    ["a month of one digit", `${TREE}/2026/8/21/a.jsonl`],
    ["a year of two digits", `${TREE}/26/08/21/a.jsonl`],
    ["a day with a space, which a lenient integer parse would read", `${TREE}/2026/08/ 5/a.jsonl`],
    ["a sign, which a lenient integer parse would read", `${TREE}/+026/08/21/a.jsonl`],
    ["numerals of another script", `${TREE}/\u0662\u0660\u0662\u0666/08/21/a.jsonl`],
  ])("%s", (_label, path) => {
    expect(traceDayOf(path, TREE)).toBeNull();
  });
});
