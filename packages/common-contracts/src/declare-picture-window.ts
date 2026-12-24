/** Which is the oldest published day whose pictures the site still keeps? */

// A picture window is written in months and counted as thirty days each, the arithmetic the archive promise was made in.
export const DAYS_PER_PICTURE_MONTH = 30;

const MILLISECONDS_PER_DAY = 86_400_000;

/** The oldest UTC day whose pictures a window counted back from `today` keeps, or null when a negative window keeps them all. */
export function firstPictureDayKept(windowMonths: number, today: string): string | null {
  if (windowMonths < 0) return null;
  const kept = Date.parse(`${today}T00:00:00Z`) - windowMonths * DAYS_PER_PICTURE_MONTH * MILLISECONDS_PER_DAY;
  return new Date(kept).toISOString().slice(0, 10);
}
