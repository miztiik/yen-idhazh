/** How many days can a run of calendar months hold, and how many months can a window of days touch? */
import { MILLISECONDS_PER_DAY } from "./name-utc-periods";

// The Gregorian calendar repeats every 400 years, so a sweep of the month-firsts of one cycle is exact, not a sample.
const CYCLE_START_YEAR = 2000;
const CYCLE_MONTHS = 400 * 12;

const monthFirst = (index: number): number => Date.UTC(CYCLE_START_YEAR, index, 1);

/** The fewest and the most days `months` calendar months in a row can hold. */
export function daysInMonthRun(months: number): Readonly<{ fewest: number; most: number }> {
  let fewest = Number.POSITIVE_INFINITY;
  let most = 0;
  for (let start = 0; start < CYCLE_MONTHS; start += 1) {
    const days = (monthFirst(start + months) - monthFirst(start)) / MILLISECONDS_PER_DAY;
    fewest = Math.min(fewest, days);
    most = Math.max(most, days);
  }
  return { fewest, most };
}

/**
 * The most `YYYY-MM` months one read of a `days`-day window can open. Such a window reads `days + 1` days, and
 * the widest span always ends on the first of a month.
 */
export function monthsAWindowCanTouch(days: number): number {
  let widest = 1;
  for (let end = 0; end < CYCLE_MONTHS; end += 1) {
    const start = new Date(monthFirst(end) - days * MILLISECONDS_PER_DAY);
    const startIndex = (start.getUTCFullYear() - CYCLE_START_YEAR) * 12 + start.getUTCMonth();
    widest = Math.max(widest, end - startIndex + 1);
  }
  return widest;
}
