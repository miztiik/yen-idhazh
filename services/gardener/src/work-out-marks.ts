/** How far has each period been packed, from the entries the three indexes name and the year expiry reached? */
import type { LedgerPeriod } from "./name-ledger-folders";
import { dayBounds } from "./name-utc-periods";
import { newestOf } from "./pick-period-stamps";

// A mark is the newest day, month or year a compaction has packed or looked at, so the indexes say how far each step
// got and there is no second record of it to disagree with them. A pass works the marks out when it reads the indexes
// and again after it rebuilds an absent one or expires a year. After that each step moves its mark forward as it
// finishes a period and nothing moves one back, so a month dropped from an index never makes a mark fall: whatever
// decides from a mark is handed the mark as the pass holds it, never this function's answer over the entries left.
export type PeriodMarks = Readonly<Record<LedgerPeriod, string | null>>;

/**
 * The yearly mark is the newer of the newest year named and `expiredThrough`; the monthly mark the newer of the newest
 * month named and the December of the yearly mark; the daily mark the newer of the newest day named and the last day of
 * the monthly mark. Null where neither that period nor a coarser one is named.
 */
export function workOutMarks(covers: Readonly<Record<LedgerPeriod, Iterable<string>>>, expiredThrough: string | null = null): PeriodMarks {
  const yearly = newestOf([...covers.yearly, ...(expiredThrough === null ? [] : [expiredThrough])]);
  const monthly = newestOf([...covers.monthly, ...(yearly === null ? [] : [`${yearly}-12`])]);
  const daily = newestOf([...covers.daily, ...(monthly === null ? [] : [dayBounds(monthly, monthly)[1]])]);
  return { daily, monthly, yearly };
}
