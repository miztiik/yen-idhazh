/** Which periods' own files may a compaction rebuild an absent index from, and never from before the first year a ledger can hold? */
import { lookbackPeriodsOf } from "@idhazh/common-contracts";
import { newestEligibleMonth, newestEligibleYear } from "./decide-period-eligibility";
import type { ServedCompactionPolicy } from "./declare-served-compaction-policy";
import { TaskInputError } from "./declare-task-errors";
import { newestDueDay } from "./name-newest-due-day";
import { daysOfMonth, isYearStamp, monthsBetween, shiftMonth, shiftYear, startOfUtcDay } from "./name-utc-periods";
import type { PeriodMarks } from "./work-out-marks";

// An index can be absent while its periods were packed: a restore from an older commit, or a deleted file. Read as
// empty it would be written again naming only what this pass packs, and every period packed before would drop out of
// every read. So before any step runs the pass rebuilds each absent index from the files of these periods, coarsest
// first, and works the marks out again after each, because the next one's periods start where the coarser rebuild
// left them. `firstLedgerYear` bounds only these lists, so a rebuild never searches a period from before the first
// year any ledger held a row, and its read does not grow with the history. A range a person named never narrows
// them: a rebuilt index is written whole, and a period it left out would be left out of every read for ever.
export type RebuildInput = Readonly<{
  policy: ServedCompactionPolicy;
  // The wake's UTC day.
  today: string;
  // The first UTC year a ledger can hold, from the Gardener's config.
  firstLedgerYear: string;
}>;

// January of the first year a ledger can hold: no month list starts before it.
function floorMonthOf(firstLedgerYear: string): string {
  if (!isYearStamp(firstLedgerYear)) throw new TaskInputError(`the first ledger year is YYYY, not ${JSON.stringify(firstLedgerYear)}`);
  return `${firstLedgerYear}-01`;
}

const later = (left: string, right: string): string => (left > right ? left : right);

/** Each year from the first ledger year to the newest old enough to pack, oldest first; none when the declaration packs no year. */
export function pickYears(input: RebuildInput): string[] {
  const { policy, today, firstLedgerYear } = input;
  floorMonthOf(firstLedgerYear);
  if (policy.monthly_keep_days === null) return [];
  const newest = Number(newestEligibleYear({ now: startOfUtcDay(today), afterDays: policy.monthly_keep_days }));
  const years: string[] = [];
  for (let year = Number(firstLedgerYear); year <= newest; year += 1) years.push(String(year).padStart(4, "0"));
  return years;
}

/**
 * Each month from the January after the yearly mark, or from the first ledger year's January with no mark, to the
 * newest month old enough to close, oldest first. A served declaration keeps every month, so the months never start
 * at a keep line.
 */
export function pickMonths(input: RebuildInput & Readonly<{ marks: PeriodMarks }>): string[] {
  const { policy, today, firstLedgerYear, marks } = input;
  const floor = floorMonthOf(firstLedgerYear);
  const first = later(marks.yearly === null ? floor : `${shiftYear(marks.yearly, 1)}-01`, floor);
  const newest = newestEligibleMonth({ now: startOfUtcDay(today), afterDays: policy.daily_keep_days });
  return first <= newest ? monthsBetween(first, newest) : [];
}

/**
 * Each day from the month after the monthly mark to the newest due day, oldest first. With no monthly mark the days
 * start at the month a first day run looks back to, or at the first month of an operator range when that is earlier.
 */
export function pickDays(input: RebuildInput & Readonly<{ marks: PeriodMarks; operatorRange: readonly [string, string] | null }>): string[] {
  const { policy, today, firstLedgerYear, marks, operatorRange } = input;
  const floor = floorMonthOf(firstLedgerYear);
  const newest = newestDueDay(policy, today);
  const newestMonth = newest.slice(0, 7);
  let first: string;
  if (marks.monthly !== null) {
    first = shiftMonth(marks.monthly, 1);
  } else {
    first = shiftMonth(newestMonth, -lookbackPeriodsOf(policy));
    if (operatorRange !== null && operatorRange[0] < first) first = operatorRange[0];
  }
  first = later(first, floor);
  if (first > newestMonth) return [];
  return monthsBetween(first, newestMonth).flatMap(month => daysOfMonth(month)).filter(day => day <= newest);
}
