/** Which UTC day does a file under a trial root record, read off its path below the root? */
import { daysInMonth, isMonthStem, isUtcDay } from "./name-utc-periods";

// A trial root mirrors `state/`, so it carries every grammar the tree carries: a `<YYYY>/<MM>/<DD>.csv` day file,
// a `<YYYY>/<MM>/<DD>-<ordinal>-<shard>.jsonl` trace, a `<YYYY-MM-DD>-<execution>-<attempt>-<job>-<shard>.csv`
// segment and a `<YYYY-MM>.csv` month head. One expression reads all four, because the thing they agree on is the
// date and the thing they disagree on is everything else. The first date in the path wins. The digits are ASCII:
// another script's numerals name no day of this tree.
const TRIAL_DAY = /(\d{4})[/-](\d{2})(?:[/-](\d{2}))?/;

/**
 * The `YYYY-MM-DD` day a path below a trial root records, or null when it spells none. A month head has no day of
 * its own, so it takes the last day of its month: a month is inside the window while any day in it is. A date
 * that is no real calendar day or month names no day, whatever its digits, so a file is never dated by arithmetic
 * over a month that does not exist, and a file whose path spells no day is kept.
 */
export function trialDayOf(relativePath: string): string | null {
  const found = TRIAL_DAY.exec(relativePath);
  if (found === null) return null;
  const [, year = "", month = "", day] = found;
  if (day === undefined) {
    const stem = `${year}-${month}`;
    return isMonthStem(stem) ? `${stem}-${String(daysInMonth(stem)).padStart(2, "0")}` : null;
  }
  const text = `${year}-${month}-${day}`;
  return isUtcDay(text) ? text : null;
}
