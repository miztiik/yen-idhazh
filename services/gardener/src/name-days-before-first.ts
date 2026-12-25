/** Which days before a ledger's first named day does a late raw day move its start back over? */
import type { PeriodEntries } from "./declare-period-entries";
import { addUtcDays, daysFromTo } from "./name-utc-periods";

/** Every day from the oldest late day up to the ledger's first named day, newest first, so a stop leaves no hole. */
export function nameDaysBeforeFirst(late: readonly string[], entries: PeriodEntries): string[] {
  const named = [
    ...entries.daily.keys(),
    ...[...entries.monthly.keys()].map(month => `${month}-01`),
    ...[...entries.yearly.keys()].map(year => `${year}-01-01`),
  ].sort();
  const oldest = late[0];
  const first = named[0];
  if (oldest === undefined || first === undefined || oldest >= first) return [];
  return daysFromTo(oldest, addUtcDays(first, -1)).reverse();
}
