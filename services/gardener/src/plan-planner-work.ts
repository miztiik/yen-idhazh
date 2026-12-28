/** Which periods does one planner day step take, in order, and is there a raw day no period can take? */
import type { LedgerPeriod } from "./name-ledger-folders";
import type { PeriodMarks } from "./work-out-marks";

/** One period the step takes. `reopened` says a late raw day brought back a period already packed. */
export type PlannerWork = Readonly<{ period: LedgerPeriod; covers: string; reopened: boolean }>;

export type PlannerPlan =
  // A raw day in a closed month that no month or year entry holds: the step takes nothing.
  | Readonly<{ status: "refused"; day: string }>
  | Readonly<{ status: "planned"; items: readonly PlannerWork[] }>;

export type PlanPlannerInput = Readonly<{
  rawDays: readonly string[];
  // The new days, and the days that move the ledger's start back, in the order they are taken.
  days: readonly string[];
  marks: PeriodMarks;
  monthlyEntries: ReadonlySet<string>;
  yearlyEntries: ReadonlySet<string>;
  // Whether this pass has already written the period's file, which holds its raw files already.
  isWritten: (period: LedgerPeriod, covers: string) => boolean;
}>;

/**
 * A closed period that raw files landed in comes first, then every raw day waiting at or below the daily mark, then the
 * days given. A day is taken by the coarsest period that holds it, and a period is taken once.
 */
export function planPlannerWork(input: PlanPlannerInput): PlannerPlan {
  const { rawDays, days, marks, monthlyEntries, yearlyEntries, isWritten } = input;
  const items: PlannerWork[] = [];
  const planned = new Set<string>();
  const take = (period: LedgerPeriod, covers: string, reopened: boolean): void => {
    const key = `${period} ${covers}`;
    if (planned.has(key) || isWritten(period, covers)) return;
    planned.add(key);
    items.push({ period, covers, reopened });
  };
  const closed = (month: string): boolean => marks.monthly !== null && month <= marks.monthly;

  const again: string[] = [];
  for (const day of rawDays) {
    if (marks.daily === null || day > marks.daily) continue;
    const month = day.slice(0, 7);
    const year = day.slice(0, 4);
    if (monthlyEntries.has(month)) {
      if (yearlyEntries.has(year)) take("yearly", year, true);
      else take("monthly", month, true);
    } else if (closed(month) && !yearlyEntries.has(year)) return { status: "refused", day };
    else if (!days.includes(day)) again.push(day);
  }
  for (const day of [...again, ...days]) {
    const month = day.slice(0, 7);
    const year = day.slice(0, 4);
    if (yearlyEntries.has(year)) take("yearly", year, false);
    else if (monthlyEntries.has(month)) take("monthly", month, false);
    else if (closed(month)) return { status: "refused", day };
    else take("daily", day, false);
  }
  return { status: "planned", items };
}
