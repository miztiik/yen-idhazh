/** How many newsrooms ran a story on the last earlier day it ran? */
import type { NewsroomOf } from "./read-feed-newsrooms";

export type PreviousDayReport = { item_id: string; source_id: string; same_story_as?: string | null };
export type PreviousDay = { date: string; items: readonly PreviousDayReport[] };

/**
 * `linked` holds the earlier-day reports the cluster step joined to today's story.
 * The whole group of the latest such day counts, not only its linked reports.
 */
export function countPreviousDayNewsrooms(
  linked: ReadonlySet<string>,
  earlier: readonly PreviousDay[],
  newsroomOf: NewsroomOf,
): number | null {
  let latest: PreviousDay | null = null;
  for (const day of earlier) {
    if ((latest === null || day.date > latest.date) && day.items.some(item => linked.has(item.item_id))) {
      latest = day;
    }
  }
  if (latest === null) return null;
  const head = (item: PreviousDayReport) => item.same_story_as ?? item.item_id;
  const stories = new Set(latest.items.filter(item => linked.has(item.item_id)).map(head));
  const newsrooms = latest.items.filter(item => stories.has(head(item))).map(item => newsroomOf(item.source_id));
  return new Set(newsrooms).size;
}
