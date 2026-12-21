/** Is this text a real UTC day, which instant does it start at, and how is an instant's day spelled? */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
// A day before year 1 has no four-digit spelling, so a cut that far back is a configuration nobody meant.
const FIRST_DAY_MS = new Date("0001-01-01T00:00:00Z").getTime();

/** The spelling of the UTC day an instant falls in. */
export function formatUtcDay(instantMs: number): string {
  return new Date(instantMs).toISOString().slice(0, 10);
}

/** The instant a `YYYY-MM-DD` UTC day starts at, or null when the text is not a real calendar day. */
export function readUtcDay(text: string): number | null {
  const match = DAY.exec(text);
  if (match === null) return null;
  const date = new Date(0);
  // `setUTCFullYear` takes a year below 100 as it is, where `Date.UTC` would take it as 19xx.
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const instant = date.getTime();
  return Number.isFinite(instant) && instant >= FIRST_DAY_MS && formatUtcDay(instant) === text ? instant : null;
}

/** The start of the UTC day `days` before the day that starts at `dayMs`. */
export function startOfDayBefore(dayMs: number, days: number): number {
  const instant = dayMs - days * MS_PER_DAY;
  if (!Number.isFinite(instant) || instant < FIRST_DAY_MS) throw new RangeError("the day falls before the first day this program can spell");
  return instant;
}

/** Whole UTC days from `earlier` to `later`, both starts of a day. Negative when `later` is first. */
export function daysBetween(earlierMs: number, laterMs: number): number {
  return Math.round((laterMs - earlierMs) / MS_PER_DAY);
}
