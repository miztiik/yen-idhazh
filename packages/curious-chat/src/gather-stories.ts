/** Which published stories, with their text and vectors, does one question's answer read? */
import type { HeadlineCount, HeadlineEntry, StoryRef } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import { inWindow, type TimeWindow } from "./parse-time-window";
import type { TurnStory } from "./run-chat-turn";
import {
  planStories, selectStories, type ChatTurn, type DayStories, type MeaningHit, type StoryPlan,
} from "./select-stories";

/** A published day, as far as an answer reads it. */
export interface PublishedDay extends DayStories {
  items: readonly (DayStories["items"][number]
    & Pick<TurnStory, "title" | "summary" | "source_name" | "published_at"> & { source_id: string })[];
}

/** The indexed stories of the months a window touches. */
export interface DigestWindow {
  entries: readonly HeadlineEntry[];
  /** The window's stories ranked by meaning against one query, best first, above the similarity floor. */
  rankByMeaning(query: string): Promise<readonly MeaningHit[]>;
  /** The story's committed search vector; null when the index holds none this build reads. */
  vectorOf(story: StoryRef): readonly number[] | null;
}

export interface DigestReader {
  readWindow(window: TimeWindow): Promise<DigestWindow>;
  /** Null when the day cannot be read. */
  readDay(date: string): Promise<PublishedDay | null>;
}

/** `source_id` names the publisher, which the page colours as the digest does. */
export type GatheredStory = TurnStory & { score: number; source_id: string };

export interface GatheredStories {
  plan: StoryPlan;
  count: HeadlineCount | null;
  stories: GatheredStory[];
}

const NOTHING: DigestWindow = { entries: [], rankByMeaning: async () => [], vectorOf: () => null };

export async function gatherStories(
  question: string,
  { earlier, today, limit, settings }: {
    earlier: ChatTurn | null; today: string; limit: number; settings: BrowserChatSettings;
  },
  reader: DigestReader,
): Promise<GatheredStories> {
  const plan = planStories(question, { earlier, today, settings });
  const digest = plan.window ? await reader.readWindow(plan.window) : NOTHING;
  const meaning: (readonly MeaningHit[])[] = [];
  for (const query of plan.queries) meaning.push(await digest.rankByMeaning(query));
  const days = plan.kind === "overview" ? await readNewestDays(digest.entries, plan.window, limit, reader) : [];
  const selection = selectStories(plan, { meaning, entries: digest.entries, days }, { limit, settings });
  const stories: GatheredStory[] = [];
  for (const { date, item_id, score } of selection.stories) {
    const item = (await reader.readDay(date))?.items.find(one => one.item_id === item_id);
    // A story its day no longer holds is left out.
    if (!item) continue;
    const { title, summary, source_name, source_id, published_at } = item;
    const vector = digest.vectorOf({ date, item_id });
    stories.push({ date, item_id, score, title, summary, source_name, source_id, published_at, vector });
  }
  return { plan, count: selection.count, stories };
}

/**
 * An overview takes leads newest day first, so once the days read hold `limit` leads no older
 * day can change the choice.
 */
async function readNewestDays(
  entries: readonly HeadlineEntry[], window: TimeWindow | null, limit: number, reader: DigestReader,
): Promise<PublishedDay[]> {
  const dates = [...new Set(entries.filter(entry => inWindow(entry.date, window)).map(entry => entry.date))];
  const days: PublishedDay[] = [];
  let leads = 0;
  for (const date of dates.sort().reverse()) {
    if (leads >= limit) break;
    const day = await reader.readDay(date);
    if (!day) continue;
    days.push(day);
    leads += day.leads?.length ?? 0;
  }
  return days;
}
