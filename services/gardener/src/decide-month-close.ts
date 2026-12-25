/** Which days does closing one month account for, what does the pass already hold of each, and which months may close? */
import type { PeriodEntries } from "./declare-period-entries";
import { daysOfMonth } from "./name-utc-periods";
import { oldestOf } from "./pick-period-stamps";
import type { PeriodMarks } from "./work-out-marks";

export type MonthSurvey = Readonly<{
  // Every UTC day of the month, or those from the ledger's first when the ledger began inside it.
  counted: readonly string[];
  // The days whose entry names a file.
  indexed: readonly string[];
  // The days no entry names at all.
  holes: readonly string[];
  // The days recorded lost before.
  lost: readonly string[];
  // The files these days' entries say were set aside before.
  setAside: number;
}>;

export function surveyMonthDays(month: string, held: PeriodEntries, marks: PeriodMarks): MonthSurvey {
  // The ledger began inside the month when nothing coarser is packed or marked and its oldest day entry falls in it.
  const coarser = held.monthly.size > 0 || held.yearly.size > 0 || marks.monthly !== null || marks.yearly !== null;
  const first = coarser ? null : oldestOf(held.daily.keys());
  const counted = daysOfMonth(month).filter(day => first === null || day >= first);
  return {
    counted,
    indexed: counted.filter(day => held.daily.get(day)?.state === "packed"),
    holes: counted.filter(day => !held.daily.has(day)),
    lost: counted.filter(day => held.daily.get(day)?.state === "lost"),
    setAside: counted.reduce((sum, day) => sum + (held.daily.get(day)?.set_aside ?? 0), 0),
  };
}

/** The months before the first one a raw day still waits in: that month is held, and no later one closes before it. */
export function closableMonths(months: readonly string[], rawDays: readonly string[]): string[] {
  const waiting = months.findIndex(month => rawDays.some(day => day.startsWith(`${month}-`)));
  return months.slice(0, waiting === -1 ? months.length : waiting);
}
