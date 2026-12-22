/** Which UTC day does a committed trace's path name, and is the path one a trace can have? */
import { MONTH_OR_DAY_SEGMENT_WIDTH, YEAR_SEGMENT_WIDTH, isDateSegment } from "./name-date-segments";
import { isUtcDay } from "./name-utc-periods";

// A trace sits at `<tree>/<YYYY>/<MM>/<DD>/<file>`. All three parts of its day come from the folders, so the file
// name says nothing about the day, and a trace written before traces carried an identity is read by the same rule
// as one written after.

/**
 * The `YYYY-MM-DD` day a trace path names, or null when it is not a trace: outside the tree, at another depth, or
 * under folders that are not a real day written as four, two and two ASCII digits. A stray file under the tree is
 * left alone because it reads as no day, and the prune deletes only on a day.
 */
export function traceDayOf(path: string, tree: string): string | null {
  if (!path.startsWith(`${tree}/`)) return null;
  const parts = path.slice(tree.length + 1).split("/");
  if (parts.length !== 4) return null;
  const [year = "", month = "", day = ""] = parts;
  if (!isDateSegment(year, YEAR_SEGMENT_WIDTH) || !isDateSegment(month, MONTH_OR_DAY_SEGMENT_WIDTH) || !isDateSegment(day, MONTH_OR_DAY_SEGMENT_WIDTH)) return null;
  const text = `${year}-${month}-${day}`;
  return isUtcDay(text) ? text : null;
}
