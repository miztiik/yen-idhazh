/** Does each step of a compaction take the periods the ledger's marks, the wake's UTC day, the declaration and a person's range allow, and no others? */
import { describe, expect, test } from "bun:test";
import { PeriodsChosenDataSchema } from "@idhazh/common-contracts";
import type { StepChoice } from "@idhazh/common-contracts";
import { chooseCompactionPeriods } from "../src/choose-compaction-periods";
import type { PeriodsChosen } from "../src/choose-compaction-periods";
import { chooseFirstRunMonths } from "../src/choose-first-run-months";
import { isServedCompactionPolicy } from "../src/declare-served-compaction-policy";
import { nameIdleOutcome } from "../src/name-idle-outcome";
import { daysFromTo, monthsBetween } from "../src/name-utc-periods";
import { workOutMarks } from "../src/work-out-marks";
import { PACKS_YEARS, buildCompactionPolicy, parseCompactionPolicy } from "./build-compaction-policy";

// The wake the six ledgers failed on, and the first day the ledger the Python cases build holds.
const FAILED_WAKE = "2026-10-04";
const FIRST_DAY = "2026-09-12";

type Held = Readonly<{ daily?: readonly string[]; monthly?: readonly string[]; yearly?: readonly string[]; rawDays?: readonly string[]; expiredThrough?: string | null }>;
type Options = Readonly<{ policy?: Record<string, unknown>; operator?: [string, string] | null }>;

// A ledger as a pass reads it: the marks are worked out from the entries, as every pass works them out. The choice is
// held to the event's own contract every time, so no case can pass with a shape the event would refuse.
function chooseOn(today: string, held: Held, options: Options = {}): PeriodsChosen {
  const [daily, monthly, yearly] = [held.daily ?? [], held.monthly ?? [], held.yearly ?? []];
  const chosen = chooseCompactionPeriods({
    ledger: "visual-prunes", policy: buildCompactionPolicy(options.policy), today, operatorRange: options.operator ?? null,
    marks: workOutMarks({ daily, monthly, yearly }, held.expiredThrough ?? null), indexed: { daily, monthly }, rawDays: held.rawDays ?? [],
  });
  PeriodsChosenDataSchema.parse({ severity: "info", ...chosen });
  return chosen;
}

type Shape = [start: string, first: string | null, last: string | null, stopped: string | null, resume: string | null];
const shape = (choice: StepChoice | null): Shape => {
  if (choice === null) throw new Error("the step chose nothing at all");
  return [choice.start, choice.first, choice.last, choice.stopped_because, choice.resume_from];
};
const NOTHING: Shape = ["none", null, null, null, null];

describe("the month step", () => {
  // The first and last day each of the six ledgers' daily index named on 2026-10-04, when each of their compactions failed
  // refusing a month from before the ledger began.
  test.each<[string, string, string]>([
    ["counterfactual-scores", "2026-09-01", "2026-10-01"], ["feed-health", "2026-08-01", "2026-10-01"], ["host-fingerprint", "2026-09-01", "2026-10-01"],
    ["published", "2026-08-01", "2026-10-01"], ["seen", "2026-08-01", "2026-10-01"], ["summary-quality-evals", "2026-08-01", "2026-09-30"],
  ])("%s is never offered a month from before it began", (_ledger, first, last) => {
    const held = { daily: daysFromTo(first, last) };

    const onTheDay = chooseOn(FAILED_WAKE, held).months;
    const later = chooseOn("2026-11-20", held).months;

    expect([onTheDay.first, onTheDay.start]).toEqual([null, "oldest-indexed"]);
    expect([null, first.slice(0, 7)]).toContain(later.first);
    expect(later.start).toBe("oldest-indexed");
  });

  test.each<[string, boolean]>([["2026-11-14", false], ["2026-11-15", true]])(
    "a month may close 45 whole days after it ends: September on %s is %p", (today, closes) => {
      const chosen = chooseOn(today, { daily: daysFromTo(FIRST_DAY, "2026-10-01") });

      expect(chosen.newest_closable_month).toBe(closes ? "2026-09" : "2026-08");
      expect([chosen.months.first, chosen.months.last]).toEqual(closes ? ["2026-09", "2026-09"] : [null, null]);
    },
  );

  test("the daily mark must reach a month's last day: 30 September closes September and 29 September does not", () => {
    const reached = chooseOn("2026-12-01", { daily: daysFromTo("2026-09-01", "2026-09-30") }).months;
    const short = chooseOn("2026-12-01", { daily: daysFromTo("2026-09-01", "2026-09-29") }).months;

    expect([reached.first, reached.last]).toEqual(["2026-09", "2026-09"]);
    expect(short.first).toBeNull();
  });

  test("the cap cuts the span and names where the next wake starts", () => {
    const choice = chooseOn("2027-06-01", { daily: daysFromTo("2026-01-01", "2026-12-31") }, { policy: { max_periods_per_run: 3 } }).months;

    expect(shape(choice)).toEqual(["oldest-indexed", "2026-01", "2026-03", "ceiling", "2026-04"]);
  });

  test("the span starts after the monthly mark", () => {
    const choice = chooseOn("2027-01-01", { daily: daysFromTo("2026-09-01", "2026-10-31"), monthly: ["2026-08"] }).months;

    expect(shape(choice)).toEqual(["mark", "2026-09", "2026-10", null, null]);
  });

  test("a ledger with nothing indexed offers nothing", () => {
    expect(shape(chooseOn("2027-01-01", {}).months)).toEqual(NOTHING);
  });

  test.each<[string, [string, string], string, Shape]>([
    ["skips a ready month", ["2026-10", "2026-10"], "2027-01-01", ["operator-range", null, null, "deferred", "2026-09"]],
    ["skips a month not ready", ["2026-10", "2026-10"], "2026-11-01", ["operator-range", null, null, null, null]],
    ["ends before", ["2026-07", "2026-08"], "2027-01-01", ["operator-range", null, null, null, null]],
    ["limits the end", ["2026-09", "2026-09"], "2027-01-01", ["mark", "2026-09", "2026-09", null, null]],
  ])("an operator range that %s", (_label, operator, today, expected) => {
    const held = { daily: daysFromTo("2026-09-01", "2026-11-30"), monthly: ["2026-08"] };

    expect(shape(chooseOn(today, held, { operator }).months)).toEqual(expected);
  });
});

describe("the day step", () => {
  test("new days run from the day after the mark to the cap", () => {
    const chosen = chooseOn(FAILED_WAKE, { daily: daysFromTo(FIRST_DAY, "2026-09-16") });

    expect(chosen.newest_eligible_day).toBe("2026-10-02");
    expect(shape(chosen.days)).toEqual(["mark", "2026-09-17", "2026-09-24", "ceiling", "2026-09-25"]);
  });

  test("new days end at the newest due day", () => {
    expect(shape(chooseOn(FAILED_WAKE, { daily: daysFromTo(FIRST_DAY, "2026-09-28") }).days)).toEqual(["mark", "2026-09-29", "2026-10-02", null, null]);
  });

  test("a mark on the newest due day offers no new day", () => {
    expect(shape(chooseOn(FAILED_WAKE, { daily: daysFromTo(FIRST_DAY, "2026-10-02") }).days)).toEqual(["mark", null, null, null, null]);
  });

  test("a first run starts at the oldest raw day in the months it looks back over, and not in May", () => {
    const held = { rawDays: ["2026-05-10", "2026-08-12", "2026-09-20"] };

    expect(shape(chooseOn(FAILED_WAKE, held, { policy: { lookback: 2 } }).days)).toEqual(["oldest-raw-day", "2026-08-12", "2026-08-19", "ceiling", "2026-08-20"]);
  });

  test("a first run with no raw day in reach takes nothing", () => {
    expect(shape(chooseOn(FAILED_WAKE, { rawDays: ["2026-05-10"] }, { policy: { lookback: 2 } }).days)).toEqual(NOTHING);
  });

  test("a first run reads the raw days it is handed in any order", () => {
    const held = { rawDays: ["2026-09-20", "2026-08-12", "2026-05-10"] };

    expect(chooseOn(FAILED_WAKE, held, { policy: { lookback: 2 } }).days.first).toBe("2026-08-12");
  });

  test.each<[string, [string, string], string, Shape]>([
    ["skips a due day", ["2026-10", "2026-10"], "2026-12-20", ["operator-range", null, null, "deferred", "2026-09-17"]],
    ["skips a day not due", ["2026-10", "2026-10"], "2026-09-18", ["operator-range", null, null, null, null]],
    ["ends before", ["2026-07", "2026-08"], "2026-12-20", ["operator-range", null, null, null, null]],
    ["limits the end", ["2026-09", "2026-09"], "2026-12-20", ["mark", "2026-09-17", "2026-09-30", null, null]],
  ])("an operator range that %s", (_label, operator, today, expected) => {
    const held = { daily: daysFromTo(FIRST_DAY, "2026-09-16") };

    expect(shape(chooseOn(today, held, { operator, policy: { max_periods_per_run: 31 } }).days)).toEqual(expected);
  });

  test.each<[string, string | null, [string, string] | null, [string, string] | null]>([
    ["runs to the mark", "2026-09-16", null, ["2026-09-04", "2026-09-16"]],
    ["is none when the mark is older than the span", "2026-09-03", null, null],
    ["is none with no mark", null, null, null],
    ["stays inside a range", "2026-10-02", ["2026-09", "2026-09"], ["2026-09-01", "2026-09-30"]],
    ["reaches a historical range up to the mark", "2026-09-03", ["2026-09", "2026-09"], ["2026-09-01", "2026-09-03"]],
    ["is none when the range is after the mark", "2026-09-16", ["2026-10", "2026-10"], null],
  ])("the re-run span %s", (_label, through, operator, span) => {
    const held = { daily: through === null ? [] : daysFromTo("2026-09-01", through) };

    expect(chooseOn(FAILED_WAKE, held, { operator }).rerun_span).toEqual(span);
  });
});

describe("the year step", () => {
  const packing = (changes: Record<string, unknown> = {}) => ({ policy: { ...PACKS_YEARS, ...changes } });

  test.each<[string, string, string, string | null]>([
    ["is not ready the day before", "2027-03-04", "2025", null], ["is ready 63 whole days after it ends", "2027-03-05", "2026", "2026"],
  ])("a year %s", (_label, today, newest, first) => {
    const chosen = chooseOn(today, { monthly: monthsBetween("2026-01", "2027-01") }, packing());

    expect(chosen.newest_closable_month).toBe("2027-01");
    expect(chosen.newest_packable_year).toBe(newest);
    expect(shape(chosen.years)).toEqual(["oldest-indexed", first, first, null, null]);
  });

  test.each<[string, [string, string] | null]>([["scheduled", null], ["the year named whole", ["2026-01", "2026-12"]]])(
    "a year waits while the monthly mark stands on its December: %s", (_label, operator) => {
      const choice = chooseOn("2027-06-01", { monthly: monthsBetween("2026-01", "2026-12") }, { ...packing(), operator }).years;

      expect([choice?.first, choice?.stopped_because]).toEqual([null, null]);
    },
  );

  test("a ledger that began in May chooses its first year", () => {
    expect(shape(chooseOn("2027-03-05", { monthly: monthsBetween("2026-05", "2027-01") }, packing()).years)).toEqual(["oldest-indexed", "2026", "2026", null, null]);
  });

  test("the years start after the yearly mark and the cap cuts them", () => {
    const held = { monthly: monthsBetween("2027-01", "2032-01"), yearly: ["2026"] };

    expect(shape(chooseOn("2032-03-05", held, packing({ max_periods_per_run: 2 })).years)).toEqual(["mark", "2027", "2028", "ceiling", "2029"]);
  });

  test("a ledger with nothing indexed offers no year", () => {
    expect(shape(chooseOn("2027-03-05", {}, packing()).years)).toEqual(NOTHING);
  });

  test("a declaration that packs no year chooses no year", () => {
    const chosen = chooseOn("2028-01-01", { monthly: monthsBetween("2026-01", "2027-01") });

    expect([chosen.newest_packable_year, chosen.years]).toEqual([null, null]);
  });

  test.each<[string, [string, string], Shape]>([
    ["names a year whole", ["2026-01", "2026-12"], ["oldest-indexed", "2026", "2026", null, null]],
    ["names one year whole and part of the next", ["2026-01", "2027-03"], ["oldest-indexed", "2026", "2026", null, null]],
    ["names the end of a year", ["2026-11", "2026-12"], ["operator-range", null, null, null, null]],
    ["names the middle of a year", ["2026-02", "2026-11"], ["operator-range", null, null, null, null]],
    ["skips a ready year", ["2027-01", "2027-12"], ["operator-range", null, null, "deferred", "2026"]],
    ["ends before", ["2025-01", "2025-12"], ["operator-range", null, null, null, null]],
  ])("an operator range that %s holds only the years it names whole", (_label, operator, expected) => {
    const held = { monthly: monthsBetween("2026-01", "2028-01") };

    expect(shape(chooseOn("2028-06-01", held, { ...packing(), operator }).years)).toEqual(expected);
  });
});

describe("what a first day run looks back over", () => {
  const asked = (changes: Record<string, unknown>, dailyMark: string | null = null, operatorRange: [string, string] | null = null) =>
    chooseFirstRunMonths({ policy: buildCompactionPolicy(changes), today: FAILED_WAKE, dailyMark, operatorRange });

  test.each<[string, Record<string, unknown>, [string, string]]>([
    ["by default the newest due day's month and the two before it", {}, ["2026-08", "2026-10"]],
    ["the months a declaration names", { lookback: 4 }, ["2026-06", "2026-10"]],
  ])("%s", (_label, changes, [first, last]) => {
    expect(asked(changes)).toEqual(monthsBetween(first, last));
  });

  test("a named range replaces the look-back", () => {
    expect(asked({}, null, ["2026-05", "2026-06"])).toEqual(["2026-05", "2026-06"]);
  });

  test("a ledger with a daily mark looks back over nothing, range or none", () => {
    expect(asked({}, "2026-09-30")).toEqual([]);
    expect(asked({}, "2026-09-30", ["2026-05", "2026-06"])).toEqual([]);
  });

  test("a range that runs backward is refused", () => {
    expect(() => asked({}, null, ["2026-06", "2026-05"])).toThrow("starts after it ends");
  });
});

describe("what a pass that took nothing says", () => {
  test("a ledger every step has nothing to start from is empty, and a range a person named is outside it", () => {
    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, {}))).toBe("empty");
    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, {}, { operator: ["2026-09", "2026-09"] }))).toBe("outside-range");
  });

  test("a ledger that has started has nothing due, whether or not its declaration packs years", () => {
    const held = { daily: daysFromTo(FIRST_DAY, "2026-10-02") };

    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, held))).toBe("not-due");
    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, held, { policy: PACKS_YEARS }))).toBe("not-due");
  });

  test("one step with something to start from is enough for not due, a range that holds nothing excepted", () => {
    const held = { rawDays: ["2026-09-20"] };

    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, held))).toBe("not-due");
    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, held, { operator: ["2026-01", "2026-01"] }))).toBe("outside-range");
  });

  test("a declaration that packs years is empty only when its year step has nothing either", () => {
    expect(nameIdleOutcome(chooseOn(FAILED_WAKE, {}, { policy: PACKS_YEARS }))).toBe("empty");
    expect(nameIdleOutcome(chooseOn("2027-06-01", { monthly: ["2026-12"] }, { policy: PACKS_YEARS }))).toBe("not-due");
  });
});

describe("what a choice is held to", () => {
  test("a mark is read as the pass holds it, and never worked out again from the entries left", () => {
    // The month the monthly mark stands on has left the index, as it would if a step took it out; the next month
    // still starts after the mark, and the oldest month indexed does not move the start.
    const marks = { daily: "2026-11-30", monthly: "2026-10", yearly: null };
    const choose = (monthly: readonly string[]) => chooseCompactionPeriods({
      ledger: "visual-prunes", policy: buildCompactionPolicy(), today: "2027-03-01", operatorRange: null, marks,
      indexed: { daily: daysFromTo("2026-11-01", "2026-11-30"), monthly }, rawDays: [],
    });

    expect(shape(choose([]).months)).toEqual(["mark", "2026-11", "2026-11", null, null]);
    expect(choose(["2026-09", "2026-10"]).months).toEqual(choose([]).months);
  });

  test("a year marked packed starts the next one after it even when no month entry is left", () => {
    const choice = chooseCompactionPeriods({
      ledger: "visual-prunes", policy: buildCompactionPolicy(PACKS_YEARS), today: "2029-06-01", operatorRange: null,
      marks: { daily: "2028-12-31", monthly: "2028-12", yearly: "2026" }, indexed: { daily: [], monthly: [] }, rawDays: [],
    }).years;

    expect(shape(choice)).toEqual(["mark", "2027", "2027", null, null]);
  });

  test("the ledger's name, its declared cap and its month deletes setting are carried into the answer", () => {
    const chosen = chooseOn(FAILED_WAKE, {}, { policy: { max_periods_per_run: 5, month_deletes_dry_run: true } });

    expect([chosen.ledger, chosen.cap, chosen.month_deletes_dry_run]).toEqual(["visual-prunes", 5, true]);
  });

  test("a monthly window that drops months is not a declaration the decisions are made for, and a served one never chooses a drop", () => {
    expect(isServedCompactionPolicy(parseCompactionPolicy({ monthly_window: { unit: "months", value: 13 } }))).toBe(false);
    expect(isServedCompactionPolicy(parseCompactionPolicy({ monthly_window: { unit: "days", value: 400 } }))).toBe(false);
    expect(isServedCompactionPolicy(parseCompactionPolicy({ monthly_window: { unit: "forever" } }))).toBe(true);
    expect(chooseOn(FAILED_WAKE, { monthly: ["2024-01"] })).toMatchObject({ keep_line: null, drops: null });
  });

  test("a range of months that runs backward is refused, as the Python choice refuses it", () => {
    expect(() => chooseOn(FAILED_WAKE, { daily: daysFromTo(FIRST_DAY, "2026-09-16") }, { operator: ["2026-10", "2026-09"] })).toThrow("starts after it ends");
  });
});
