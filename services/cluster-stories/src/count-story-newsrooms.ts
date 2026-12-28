/** How many newsrooms ran a story today, on the last earlier day it ran, and across both? */
import type { NewsroomOf } from "./read-feed-newsrooms";

export type PreviousDayReport = { item_id: string; source_id: string; same_story_as?: string | null };
export type PreviousDay = { date: string; items: readonly PreviousDayReport[] };

export type StoryNewsrooms = {
  newsrooms_today: number;
  newsrooms_previous_day: number | null;
  story_newsrooms: number;
};

/**
 * `full_member_item_ids` starts with today's `member_item_ids`; the rest are the earlier-day
 * reports the cluster step joined to the story. The previous day is the latest earlier day
 * holding one of them, and its whole story counts, not only the joined reports.
 */
export function countStoryNewsrooms(
  group: { member_item_ids: readonly string[]; full_member_item_ids: readonly string[] },
  today: ReadonlyMap<string, { source_id: string }>,
  earlier: readonly PreviousDay[],
  newsroomOf: NewsroomOf,
): StoryNewsrooms {
  const todays = new Set(group.member_item_ids.map(id => newsroomOf(today.get(id)!.source_id)));
  const linked = new Set(group.full_member_item_ids.slice(group.member_item_ids.length));
  const previous = listPreviousDayNewsrooms(linked, earlier, newsroomOf);
  return {
    newsrooms_today: todays.size,
    newsrooms_previous_day: previous?.size ?? null,
    story_newsrooms: new Set([...todays, ...(previous ?? [])]).size,
  };
}

function listPreviousDayNewsrooms(
  linked: ReadonlySet<string>,
  earlier: readonly PreviousDay[],
  newsroomOf: NewsroomOf,
): ReadonlySet<string> | null {
  let latest: PreviousDay | null = null;
  for (const day of earlier) {
    if ((latest === null || day.date > latest.date) && day.items.some(item => linked.has(item.item_id))) {
      latest = day;
    }
  }
  if (latest === null) return null;
  const head = (item: PreviousDayReport) => item.same_story_as ?? item.item_id;
  const stories = new Set(latest.items.filter(item => linked.has(item.item_id)).map(head));
  return new Set(latest.items.filter(item => stories.has(head(item))).map(item => newsroomOf(item.source_id)));
}
