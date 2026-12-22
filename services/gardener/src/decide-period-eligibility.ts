/** Is a UTC day, month or year old enough for the Gardener to act on at a given instant? */
import { MILLISECONDS_PER_DAY, addUtcDays, isMonthStem, utcDayOf } from "./name-utc-periods";
import { TaskInputError } from "./declare-task-errors";

// A period's end is a fact and a wake is not. A day ended at 00:00 UTC on the day after it, a month at 00:00
// UTC on the first of the month after it and a year at 00:00 UTC on 1 January after it, whenever the job that
// asks happened to wake, so whether a period is old enough is measured from that instant and never from the
// wake. The wait is whole days, so every wake of one UTC day gets the same answer: a period ends at 00:00 UTC
// and a whole number of days after it is 00:00 UTC too. Nothing here reads a clock; the instant is handed in.

export type EligibilityAsk = { readonly now: Date; readonly afterDays: number };

function checkAsk(ask: EligibilityAsk): number {
  const instant = ask.now.getTime();
  if (!Number.isFinite(instant)) throw new TaskInputError("the instant is not a valid date");
  if (!Number.isInteger(ask.afterDays) || ask.afterDays < 0) throw new TaskInputError("the wait is a whole number of days");
  return instant;
}

/** The instant a UTC day closed: 00:00 UTC on the day after it. */
export function endedAt(day: string): Date {
  return new Date(Date.parse(`${addUtcDays(day, 1)}T00:00:00Z`));
}

/** Whether at least `afterDays` whole days have passed since `day` ended. */
export function isEligible(day: string, ask: EligibilityAsk): boolean {
  return checkAsk(ask) - endedAt(day).getTime() >= ask.afterDays * MILLISECONDS_PER_DAY;
}

/** The newest day `isEligible` says yes to: the day `afterDays + 1` before `now`'s own UTC day. */
export function newestEligible(ask: EligibilityAsk): string {
  checkAsk(ask);
  return addUtcDays(utcDayOf(ask.now), -(ask.afterDays + 1));
}

/** The instant a UTC month closed: 00:00 UTC on the first of the month after it. `month` is `YYYY-MM`. */
export function monthEndedAt(month: string): Date {
  if (!isMonthStem(month)) throw new TaskInputError(`${JSON.stringify(month)} is not a real YYYY-MM month`);
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  const [endYear, endMonth] = number === 12 ? [year + 1, 1] : [year, number + 1];
  // Spelled as an ISO stamp because `Date.UTC` reads a year below 100 as 19xx.
  return new Date(Date.parse(`${String(endYear).padStart(4, "0")}-${String(endMonth).padStart(2, "0")}-01T00:00:00Z`));
}

/** Whether at least `afterDays` whole days have passed since `month` ended. */
export function isMonthEligible(month: string, ask: EligibilityAsk): boolean {
  return checkAsk(ask) - monthEndedAt(month).getTime() >= ask.afterDays * MILLISECONDS_PER_DAY;
}

/** The newest `YYYY-MM` month `isMonthEligible` says yes to: the month before the one holding the day `afterDays` back. */
export function newestEligibleMonth(ask: EligibilityAsk): string {
  checkAsk(ask);
  const back = addUtcDays(utcDayOf(ask.now), -ask.afterDays);
  const total = Number(back.slice(0, 4)) * 12 + Number(back.slice(5, 7)) - 2;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** The newest `YYYY` year at least `afterDays` whole days past its end: the year before the one holding the day `afterDays` back. */
export function newestEligibleYear(ask: EligibilityAsk): string {
  checkAsk(ask);
  const back = addUtcDays(utcDayOf(ask.now), -ask.afterDays);
  return String(Number(back.slice(0, 4)) - 1).padStart(4, "0");
}
