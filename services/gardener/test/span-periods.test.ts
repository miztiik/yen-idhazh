/** Does a step's span run from where it starts to the earlier of what is ready and the operator's last period, cut at the cap, and name where the next wake resumes? */
import { describe, expect, test } from "bun:test";
import type { StartReason, StepChoice } from "@idhazh/common-contracts";
import { addUtcDays, shiftMonth } from "../src/name-utc-periods";
import { spanPeriods } from "../src/span-periods";

const at = (start: StartReason, rest: Partial<Omit<StepChoice, "start">> = {}): StepChoice => ({
  start, first: null, last: null, stopped_because: null, resume_from: null, ...rest,
});

// Months, so a table row reads as the calendar does.
const months = (start: string, ready: string | null, bounds: [string, string] | null, cap = 8): StepChoice =>
  spanPeriods({ start, why: "mark", ready, bounds, cap, after: shiftMonth });

describe("a span with no operator range", () => {
  test.each<[string, string, string | null, number, StepChoice]>([
    ["runs to what is ready", "2026-03", "2026-06", 8, at("mark", { first: "2026-03", last: "2026-06" })],
    ["is cut at the cap, and the next wake resumes at the period after it", "2026-01", "2026-12", 3,
      at("mark", { first: "2026-01", last: "2026-03", stopped_because: "ceiling", resume_from: "2026-04" })],
    ["that the cap fits exactly is not cut", "2026-01", "2026-03", 3, at("mark", { first: "2026-01", last: "2026-03" })],
    ["that holds one more than the cap is cut", "2026-01", "2026-04", 3,
      at("mark", { first: "2026-01", last: "2026-03", stopped_because: "ceiling", resume_from: "2026-04" })],
    ["of a cap of one takes the start alone", "2026-05", "2026-09", 1,
      at("mark", { first: "2026-05", last: "2026-05", stopped_because: "ceiling", resume_from: "2026-06" })],
    ["of a cap of one that has one period ready is not cut", "2026-05", "2026-05", 1, at("mark", { first: "2026-05", last: "2026-05" })],
    ["is cut across a year end", "2026-11", "2027-06", 4,
      at("mark", { first: "2026-11", last: "2027-02", stopped_because: "ceiling", resume_from: "2027-03" })],
    ["has nothing when nothing is ready", "2026-03", null, 8, at("mark")],
    ["has nothing when what is ready is before the start", "2026-03", "2026-02", 8, at("mark")],
  ])("%s", (_label, start, ready, cap, expected) => {
    expect(months(start, ready, null, cap)).toEqual(expected);
  });
});

describe("a span inside an operator range", () => {
  test.each<[string, string, string | null, [string, string], StepChoice]>([
    ["is limited to the range's last period", "2026-03", "2026-12", ["2026-01", "2026-05"], at("mark", { first: "2026-03", last: "2026-05" })],
    ["is limited to what is ready when the range runs past it", "2026-03", "2026-04", ["2026-01", "2026-12"], at("mark", { first: "2026-03", last: "2026-04" })],
    ["may start at the range's first period", "2026-03", "2026-12", ["2026-03", "2026-04"], at("mark", { first: "2026-03", last: "2026-04" })],
    ["may be the range's last period alone", "2026-05", "2026-12", ["2026-01", "2026-05"], at("mark", { first: "2026-05", last: "2026-05" })],
    ["is cut at the cap before the range's end", "2026-01", "2026-12", ["2026-01", "2026-12"], at("mark", { first: "2026-01", last: "2026-03", stopped_because: "ceiling", resume_from: "2026-04" })],
    ["is nothing when the range ends before the start, and refuses nothing", "2026-06", "2026-12", ["2026-01", "2026-05"], at("operator-range")],
    ["is nothing when the range runs backward", "2026-03", "2026-12", ["2026-05", "2026-01"], at("operator-range")],
    ["is refused at the start when the range starts after a period that is ready", "2026-03", "2026-12", ["2026-05", "2026-09"],
      at("operator-range", { stopped_because: "deferred", resume_from: "2026-03" })],
    ["is refused at the start when it is the newest period ready", "2026-03", "2026-03", ["2026-05", "2026-09"],
      at("operator-range", { stopped_because: "deferred", resume_from: "2026-03" })],
    ["is not refused when the start is not ready yet", "2026-03", "2026-02", ["2026-05", "2026-09"], at("operator-range")],
    ["is not refused when nothing is ready", "2026-03", null, ["2026-05", "2026-09"], at("operator-range")],
    ["has nothing when what is ready is before the start inside the range", "2026-05", "2026-04", ["2026-01", "2026-09"], at("mark")],
  ])("%s", (_label, start, ready, bounds, expected) => {
    expect(months(start, ready, bounds, 3)).toEqual(expected);
  });
});

describe("a span of days", () => {
  test("is counted across a month and a year end, and stops at the cap", () => {
    const span = spanPeriods({ start: "2026-12-29", why: "mark", ready: "2027-02-01", bounds: null, cap: 5, after: addUtcDays });

    expect(span).toEqual(at("mark", { first: "2026-12-29", last: "2027-01-02", stopped_because: "ceiling", resume_from: "2027-01-03" }));
  });

  test("counts the 29th of a leap February", () => {
    const span = spanPeriods({ start: "2028-02-27", why: "mark", ready: "2028-03-10", bounds: null, cap: 3, after: addUtcDays });

    expect(span).toEqual(at("mark", { first: "2028-02-27", last: "2028-02-29", stopped_because: "ceiling", resume_from: "2028-03-01" }));
  });
});
