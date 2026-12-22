/** Which indexed UTC years expire on this wake, oldest first, and does a person's range refuse the expiry? */
import type { CompactionPolicy } from "@idhazh/common-contracts";
import { stopAtCeiling, stopForFault } from "./declare-compaction-stop";
import type { Stop } from "./declare-compaction-stop";
import { shiftMonth, shiftYear } from "./name-utc-periods";

/**
 * What the expiry does on a wake. A declaration that keeps every year says nothing at all. A range that would skip an
 * older indexed year is refused at the oldest indexed year and takes nothing, because expiry is a prefix: skipping an
 * older year would leave the mark standing over rows that live. Otherwise the years to take, possibly none, and a
 * ceiling stop at the next year due when the cap cut the list short.
 */
export type ExpiryDecision =
  | Readonly<{ kind: "keeps-every-year" }>
  | Readonly<{ kind: "refused"; stop: Stop }>
  | Readonly<{ kind: "chosen"; years: readonly string[]; stop: Stop | null }>;

export type ExpiryInput = Readonly<{
  policy: Pick<CompactionPolicy, "yearly_prune_enable" | "yearly_keep_months" | "max_periods_per_run">;
  // The wake's UTC day: a year is due once 00:00 UTC on this day is at or past the instant it expires.
  today: string;
  // The years the yearly index names, entries with no file included.
  indexedYears: Iterable<string>;
  // The first and last UTC month a person named for the run, or null on a scheduled wake.
  operatorRange: readonly [string, string] | null;
}>;

/** The UTC day, at 00:00 UTC, a year expires: the first of the month `months` calendar months after the year's end. */
export function expiryDayOf(year: string, months: number): string {
  return `${shiftMonth(`${shiftYear(year, 1)}-01`, months)}-01`;
}

/** Which indexed years expire now, and whether a range refuses it. Takes nothing and opens nothing. */
export function decideYearlyExpiry(input: ExpiryInput): ExpiryDecision {
  const { policy, today, operatorRange } = input;
  const keepMonths = policy.yearly_keep_months;
  if (!policy.yearly_prune_enable || keepMonths === null) return { kind: "keeps-every-year" };
  const indexed = [...new Set(input.indexedYears)].sort();
  let due = indexed.filter(year => today >= expiryDayOf(year, keepMonths));
  if (operatorRange !== null) {
    due = due.filter(year => operatorRange[0] <= `${year}-01` && `${year}-12` <= operatorRange[1]);
    const [oldestDue, oldestIndexed] = [due[0], indexed[0]];
    if (oldestDue !== undefined && oldestIndexed !== undefined && oldestIndexed < oldestDue) {
      return { kind: "refused", stop: stopForFault(oldestIndexed, "range-starts-late") };
    }
  }
  const years = due.slice(0, policy.max_periods_per_run);
  const next = due[years.length];
  return { kind: "chosen", years, stop: next === undefined ? null : stopAtCeiling(next) };
}
