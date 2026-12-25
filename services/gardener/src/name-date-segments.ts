/** What may one `<YYYY>/<MM>/<DD>` segment of a day folder's path be? */

// A year is four digits; a month and a day are two. These are the layout of every day tree the repository keeps.
export const YEAR_SEGMENT_WIDTH = 4;
export const MONTH_OR_DAY_SEGMENT_WIDTH = 2;

/**
 * Exactly `width` ASCII digits. `[0-9]` is written out, as it is the half of the rule that refuses another
 * script's numerals, so a segment this accepts is one a date parse reads the same way everywhere.
 */
export function isDateSegment(name: string, width: number): boolean {
  return name.length === width && /^[0-9]+$/.test(name);
}
