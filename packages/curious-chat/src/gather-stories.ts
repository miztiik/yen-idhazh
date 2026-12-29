/** Which published stories, with their text, does one question's answer choose from? */
import type { PromptStory } from "./build-answer-prompt";
import type { HeadlineCount, HeadlineEntry } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import { inWindow, resolveTimeWindow, type TimeWindow } from "./parse-time-window";
import { selectStories, type DayStories, type MeaningHit, type StoryPlan } from "./select-stories";

/** A published day, as far as an answer reads it. */
export interface PublishedDay extends DayStories {
  items: readonly (DayStories["items"][number]
    & Pick<PromptStory, "title" | "summary" | "source_name" | "published_at"> & { source_id: string })[];
}

/** The indexed stories of the months a window touches. */
export interface DigestWindow {
  entries: readonly HeadlineEntry[];
  /** The window's stories ranked by meaning against one query, best first, above the similarity floor. */
  rankByMeaning(query: string): Promise<readonly MeaningHit[]>;
}

export interface DigestReader {
  readWindow(window: TimeWindow): Promise<DigestWindow>;
  /** Null when the day cannot be read. */
  readDay(date: string): Promise<PublishedDay | null>;
}

/** `source_id` names the publisher, which the page colours as the digest does. */
export type GatheredStory = PromptStory & { score: number; source_id: string; same_story_as: string | null };

export interface GatheredStories {
  count: HeadlineCount | null;
  stories: GatheredStory[];
  /** The days read: as asked, or the newest published day while today has none. */
  window: TimeWindow | null;
  /** That newest day, when it was read in place of today; else null. */
  newest_day: string | null;
}

const NOTHING: DigestWindow = { entries: [], rankByMeaning: async () => [] };

export async function gatherStories(
  plan: StoryPlan, { limit, today, settings }: { limit: number; today: string; settings: BrowserChatSettings },
  reader: DigestReader,
): Promise<GatheredStories> {
  const read = new Map<string, Promise<PublishedDay | null>>();
  // Candidates share days, so each day is read once.
  const readDay = (date: string) => {
    const day = read.get(date) ?? reader.readDay(date);
    read.set(date, day);
    return day;
  };
  let { window } = plan;
  let newest_day: string | null = null;
  let digest = window ? await reader.readWindow(window) : NOTHING;
  // Until the day's first publication, "today" means the newest published day.
  if (window?.from === today && !digest.entries.some(entry => inWindow(entry.date, window))) {
    const recent = await reader.readWindow(resolveTimeWindow([], today, settings)!);
    newest_day = recent.entries.map(entry => entry.date).filter(date => date < today).sort().at(-1) ?? null;
    if (newest_day) [digest, window] = [recent, { from: newest_day, to: newest_day }];
  }
  const meaning: (readonly MeaningHit[])[] = [];
  for (const query of plan.queries) meaning.push(await digest.rankByMeaning(query));
  const days = plan.kind === "overview" ? await readNewestDays(digest.entries, window, limit, readDay) : [];
  const selection = selectStories({ ...plan, window }, { meaning, entries: digest.entries, days }, { limit, settings });
  const stories: GatheredStory[] = [];
  for (const { date, item_id, score } of selection.stories) {
    const item = (await readDay(date))?.items.find(one => one.item_id === item_id);
    // A story its day no longer holds is left out.
    if (!item) continue;
    const { title, summary, source_name, source_id, published_at, same_story_as = null } = item;
    stories.push({ date, item_id, score, title, summary, source_name, source_id, published_at, same_story_as });
  }
  return { count: selection.count, stories, window, newest_day };
}

/**
 * An overview takes leads newest day first, so once the days read hold `limit` leads no older
 * day can change the choice.
 */
async function readNewestDays(
  entries: readonly HeadlineEntry[], window: TimeWindow | null, limit: number,
  readDay: (date: string) => Promise<PublishedDay | null>,
): Promise<PublishedDay[]> {
  const dates = [...new Set(entries.filter(entry => inWindow(entry.date, window)).map(entry => entry.date))];
  const days: PublishedDay[] = [];
  let leads = 0;
  for (const date of dates.sort().reverse()) {
    if (leads >= limit) break;
    const day = await readDay(date);
    if (!day) continue;
    days.push(day);
    leads += day.leads?.length ?? 0;
  }
  return days;
}
