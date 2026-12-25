/** Which months does packing one year account for? */
import type { PeriodEntries } from "./declare-period-entries";
import { monthsOfYear } from "./name-utc-periods";
import { oldestOf } from "./pick-period-stamps";
import type { PeriodMarks } from "./work-out-marks";

export function countYearMonths(year: string, held: PeriodEntries, marks: PeriodMarks): string[] {
  // The ledger began inside the year when no year is packed or marked and its oldest month entry falls in it.
  const first = held.yearly.size > 0 || marks.yearly !== null ? null : oldestOf(held.monthly.keys());
  return monthsOfYear(year).filter(month => first === null || month >= first);
}
