/** What does one month's page file hold once a passed run adds its day? */
import {
  THINKLE_PAGE_DIRECTORY, THINKLE_PAGE_VERSION, ThinklePageMonthSchema, type ThinklePageEntry, type ThinklePageMonth,
} from "@idhazh/common-contracts";

export const thinklePagePath = (date: string): string =>
  `frontend/public/${THINKLE_PAGE_DIRECTORY}/${date.slice(0, 7)}.json`;

/** A rerun replaces its day's entry. */
export function addPageEntry(held: ThinklePageMonth | null, entry: ThinklePageEntry): ThinklePageMonth {
  const month = entry.date.slice(0, 7);
  if (held !== null && held.month !== month) throw new Error(`The page file holds ${held.month}, not ${month}`);
  const others = (held?.entries ?? []).filter(each => each.date !== entry.date);
  const entries = [...others, entry].sort((left, right) => right.date.localeCompare(left.date));
  return ThinklePageMonthSchema.parse({ version: THINKLE_PAGE_VERSION, month, entries });
}
