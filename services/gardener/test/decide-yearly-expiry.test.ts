/** Does a year expire exactly 36 calendar months after its UTC end, oldest first to the cap, never ahead of an older year a range would skip? */
import { describe, expect, test } from "bun:test";
import { decideYearlyExpiry, expiryDayOf } from "../src/decide-yearly-expiry";
import type { ExpiryDecision } from "../src/decide-yearly-expiry";
import { buildCompactionPolicy } from "./build-compaction-policy";

const EXPIRES = { monthly_keep_days: 93, yearly_keep_months: 36, yearly_prune_enable: true };

const decide = (
  today: string, years: Iterable<string>, changes: Record<string, unknown> = {}, operatorRange: [string, string] | null = null,
): ExpiryDecision => decideYearlyExpiry({ policy: buildCompactionPolicy({ ...EXPIRES, ...changes }), today, indexedYears: years, operatorRange });

const chosen = (years: string[], resume: string | null = null): ExpiryDecision => ({
  kind: "chosen", years, stop: resume === null ? null : { because: "ceiling", resume_from: resume, fault: null },
});

describe("when a year expires", () => {
  // The Python `expires_at` cases: a year ends at its UTC year end, and lives exactly `months` calendar months more.
  test.each([["2026", 36, "2030-01-01"], ["2026", 37, "2030-02-01"], ["2026", 1, "2027-02-01"], ["2026", 12, "2028-01-01"], ["2027", 14, "2029-03-01"]])(
    "the year %s kept %i months expires at 00:00 UTC on %s", (year, months, day) => {
      expect(expiryDayOf(year, months)).toBe(day);
    },
  );

  test.each<[string, string, string[], string[]]>([
    ["the day before its end plus 36 months", "2029-12-31", ["2026", "2027"], []],
    ["the day it expires", "2030-01-01", ["2026", "2027"], ["2026"]],
    ["a year later", "2031-01-01", ["2026", "2027"], ["2026", "2027"]],
  ])("on %s the years due are those expired", (_label, today, indexed, years) => {
    expect(decide(today, indexed)).toEqual(chosen(years));
  });

  test("a longer keep leaves the year alone, and a dry run decides what a live pass does", () => {
    expect(decide("2030-01-01", ["2026", "2027"], { yearly_keep_months: 37 })).toEqual(chosen([]));
    expect(decide("2030-01-01", ["2026", "2027"], { dry_run: true })).toEqual(chosen(["2026"]));
  });

  test("a declaration with expiry off, or with no keep set, keeps every year and says nothing of any", () => {
    expect(decide("2030-01-01", ["2026"], { yearly_prune_enable: false })).toEqual({ kind: "keeps-every-year" });
    expect(decide("2099-01-01", ["2026"], { yearly_prune_enable: false, yearly_keep_months: null })).toEqual({ kind: "keeps-every-year" });
  });

  test("a ledger with no year indexed takes none, and says so", () => {
    expect(decide("2031-01-01", [])).toEqual(chosen([]));
  });
});

describe("the cap", () => {
  const indexed = ["2024", "2025", "2026"];

  test("takes the oldest years first and names the next due year for the next wake", () => {
    expect(decide("2030-01-01", indexed, { max_periods_per_run: 1 })).toEqual(chosen(["2024"], "2025"));
    expect(decide("2030-01-01", indexed, { max_periods_per_run: 2 })).toEqual(chosen(["2024", "2025"], "2026"));
  });

  test("a cap that fits every due year names no stop", () => {
    expect(decide("2030-01-01", indexed, { max_periods_per_run: 3 })).toEqual(chosen(indexed));
    expect(decide("2030-01-01", indexed)).toEqual(chosen(indexed));
  });

  test("a restart after each year's entry is gone takes the next, and the last leaves nothing", () => {
    expect(decide("2030-01-01", ["2025", "2026"], { max_periods_per_run: 1 })).toEqual(chosen(["2025"], "2026"));
    expect(decide("2030-01-01", ["2026"], { max_periods_per_run: 1 })).toEqual(chosen(["2026"]));
    expect(decide("2030-01-01", [], { max_periods_per_run: 1 })).toEqual(chosen([]));
  });

  test("a year not yet due is not offered to fill the cap", () => {
    expect(decide("2029-06-01", ["2024", "2025", "2026"], { max_periods_per_run: 5 })).toEqual(chosen(["2024", "2025"]));
  });

  test("years are taken oldest first whatever order the index is handed over in, and each once", () => {
    expect(decide("2030-01-01", new Set(["2026", "2024", "2025", "2024"]), { max_periods_per_run: 2 })).toEqual(chosen(["2024", "2025"], "2026"));
  });
});

describe("a range a person named", () => {
  const indexed = ["2026", "2027"];

  test("that holds an older indexed year's whole year and every newer one takes them all", () => {
    expect(decide("2031-01-01", indexed, {}, ["2026-01", "2027-12"])).toEqual(chosen(["2026", "2027"]));
  });

  test("that skips an older indexed year is refused at the oldest year, and takes nothing", () => {
    expect(decide("2031-01-01", indexed, {}, ["2027-01", "2027-12"])).toEqual({
      kind: "refused", stop: { because: "deferred", resume_from: "2026", fault: "range-starts-late" },
    });
  });

  test("that holds a year only in part does not hold it", () => {
    expect(decide("2031-01-01", indexed, {}, ["2026-02", "2027-12"])).toMatchObject({ kind: "refused" });
    expect(decide("2031-01-01", indexed, {}, ["2026-01", "2027-11"])).toEqual(chosen(["2026"]));
  });

  test("that holds only the oldest year takes it and leaves the newer for a wider range", () => {
    expect(decide("2031-01-01", indexed, {}, ["2026-01", "2026-12"])).toEqual(chosen(["2026"]));
  });

  test("that holds no due year takes none and refuses nothing", () => {
    expect(decide("2031-01-01", indexed, {}, ["2028-01", "2028-12"])).toEqual(chosen([]));
    expect(decide("2031-01-01", indexed, {}, ["2024-01", "2024-12"])).toEqual(chosen([]));
  });

  test("that skips several older indexed years is refused at the oldest of them", () => {
    expect(decide("2031-01-01", ["2025", "2026", "2027"], { max_periods_per_run: 1 }, ["2027-01", "2027-12"])).toEqual({
      kind: "refused", stop: { because: "deferred", resume_from: "2025", fault: "range-starts-late" },
    });
  });
});
