/** Is a period old enough exactly when its own end says so, whenever the job wakes, and which instant does the answer change at? */
import { describe, expect, test } from "bun:test";
import {
  endedAt, isEligible, isMonthEligible, monthEndedAt, newestEligible, newestEligibleMonth, newestEligibleYear,
} from "../src/decide-period-eligibility";
import { addUtcDays } from "../src/name-utc-periods";

// Six days, the last of them the day the wakes fall on, and the wakes a Gardener schedule might use on it.
const DAYS = Array.from({ length: 6 }, (_unused, offset) => addUtcDays("2026-09-20", offset));
const TODAY = DAYS[DAYS.length - 1] ?? "";
const WAKES = ["00:00", "00:40", "12:00", "23:00", "23:59"];

const at = (day: string, clock: string) => new Date(`${day}T${clock}:00Z`);
const eligibleAt = (now: Date, afterDays: number) => DAYS.filter(day => isEligible(day, { now, afterDays }));
const justBefore = (instant: Date) => new Date(instant.getTime() - 1);

describe("a day", () => {
  test("ends at midnight UTC on the day after it", () => {
    expect(endedAt("2026-09-24").toISOString()).toBe("2026-09-25T00:00:00.000Z");
    expect(endedAt("2026-12-31").toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  test("at one whole day waited the answer is the same at every wake of a day, and changes at the next midnight", () => {
    for (const clock of WAKES) expect(eligibleAt(at(TODAY, clock), 1)).toEqual(DAYS.slice(0, -2));
    expect(eligibleAt(at(addUtcDays(TODAY, 1), "00:00"), 1)).toEqual(DAYS.slice(0, -1));
  });

  test.each([1, 2, 3])("no wake of a day moves the boundary at %i days waited", afterDays => {
    const answers = WAKES.map(clock => eligibleAt(at(TODAY, clock), afterDays));
    for (const answer of answers) expect(answer).toEqual(DAYS.slice(0, DAYS.length - 1 - afterDays));
  });

  test.each([1, 2, 15, 360])("turns eligible at its end plus %i days, and not a millisecond before", afterDays => {
    const boundary = new Date(endedAt("2026-09-24").getTime() + afterDays * 86_400_000);

    expect(isEligible("2026-09-24", { now: justBefore(boundary), afterDays })).toBe(false);
    expect(isEligible("2026-09-24", { now: boundary, afterDays })).toBe(true);
  });

  test("an instant given in another zone is counted by its UTC day", () => {
    // 26 September stays the local date in both, and the UTC date crosses midnight between them.
    const beforeUtcMidnight = new Date("2026-09-26T05:29:59+05:30");
    const atUtcMidnight = new Date("2026-09-26T05:30:00+05:30");

    expect(newestEligible({ now: beforeUtcMidnight, afterDays: 1 })).toBe("2026-09-23");
    expect(newestEligible({ now: atUtcMidnight, afterDays: 1 })).toBe("2026-09-24");
    expect(isEligible("2026-09-24", { now: beforeUtcMidnight, afterDays: 1 })).toBe(false);
    expect(isEligible("2026-09-24", { now: atUtcMidnight, afterDays: 1 })).toBe(true);
  });

  test("an instant that is not a date is refused, as Python refuses an instant with no zone", () => {
    expect(() => isEligible("2026-09-24", { now: new Date("not a date"), afterDays: 1 })).toThrow();
    expect(() => newestEligible({ now: new Date(Number.NaN), afterDays: 1 })).toThrow();
  });

  test.each([1, 2, 15])("the newest eligible day is the newest day the rule says yes to at %i days waited", afterDays => {
    for (const clock of WAKES) {
      const now = at(TODAY, clock);
      const newest = newestEligible({ now, afterDays });

      expect(isEligible(newest, { now, afterDays })).toBe(true);
      expect(isEligible(addUtcDays(newest, 1), { now, afterDays })).toBe(false);
    }
    expect(newestEligible({ now: at(TODAY, "00:40"), afterDays: 1 })).toBe("2026-09-23");
  });
});

describe("a month", () => {
  test("ends at midnight UTC on the first of the month after it", () => {
    expect(monthEndedAt("2026-08").toISOString()).toBe("2026-09-01T00:00:00.000Z");
    expect(monthEndedAt("2026-12").toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  test("turns eligible at its end plus the days, whatever the wake", () => {
    // 45 days after August ends is 00:00 UTC on 16 October.
    const boundary = new Date("2026-10-16T00:00:00Z");

    expect(boundary.getTime() - monthEndedAt("2026-08").getTime()).toBe(45 * 86_400_000);
    expect(isMonthEligible("2026-08", { now: justBefore(boundary), afterDays: 45 })).toBe(false);
    for (const clock of WAKES) expect(isMonthEligible("2026-08", { now: at("2026-10-16", clock), afterDays: 45 })).toBe(true);
  });

  test("an instant given in another zone is counted by its UTC month", () => {
    const beforeUtcMidnight = new Date("2026-10-16T05:29:59+05:30");
    const atUtcMidnight = new Date("2026-10-16T05:30:00+05:30");

    expect(newestEligibleMonth({ now: beforeUtcMidnight, afterDays: 45 })).toBe("2026-07");
    expect(newestEligibleMonth({ now: atUtcMidnight, afterDays: 45 })).toBe("2026-08");
    expect(isMonthEligible("2026-08", { now: beforeUtcMidnight, afterDays: 45 })).toBe(false);
    expect(isMonthEligible("2026-08", { now: atUtcMidnight, afterDays: 45 })).toBe(true);
  });

  test("a month that is no month is refused", () => {
    expect(() => monthEndedAt("2026-13")).toThrow();
  });
});

describe("a year", () => {
  test("is the newest one whose 1 January is at least the days waited behind the instant", () => {
    expect(newestEligibleYear({ now: new Date("2027-01-01T00:00:00Z"), afterDays: 0 })).toBe("2026");
    expect(newestEligibleYear({ now: new Date("2026-12-31T23:59:59Z"), afterDays: 0 })).toBe("2025");
    expect(newestEligibleYear({ now: new Date("2027-01-31T00:00:00Z"), afterDays: 30 })).toBe("2026");
    expect(newestEligibleYear({ now: new Date("2027-01-30T23:59:59Z"), afterDays: 30 })).toBe("2025");
  });
});
