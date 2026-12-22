/** Which months does a day step with no mark look back over for its oldest raw day? */
import { lookbackPeriodsOf } from "@idhazh/common-contracts";
import type { CompactionPolicy } from "@idhazh/common-contracts";
import { monthsBetween, shiftMonth } from "./name-utc-periods";
import { newestDueDay } from "./name-newest-due-day";

export type FirstRunInput = Readonly<{
  policy: CompactionPolicy;
  today: string;
  // The newest day the daily index names, or null when the ledger has no daily mark yet.
  dailyMark: string | null;
  // The first and last UTC month a person named for the run, or null on a scheduled wake.
  operatorRange: readonly [string, string] | null;
}>;

/**
 * None once the ledger has a daily mark. Otherwise the months of the operator's range, or the month that holds the
 * newest due day and the `lookback` months before it (two when the declaration names none). The pass names their raw
 * folders before it chooses, so a raw day is seen before the choice starts at it.
 */
export function chooseFirstRunMonths(input: FirstRunInput): string[] {
  const { policy, today, dailyMark, operatorRange } = input;
  if (dailyMark !== null) return [];
  if (operatorRange !== null) return monthsBetween(operatorRange[0], operatorRange[1]);
  const newest = newestDueDay(policy, today).slice(0, 7);
  return monthsBetween(shiftMonth(newest, -lookbackPeriodsOf(policy)), newest);
}
