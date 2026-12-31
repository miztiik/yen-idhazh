/** Which published stories, with their text, does one question's answer choose from? */
import type { PromptStory } from "./build-answer-prompt";
import type { HeadlineCount, HeadlineEntry } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { RetrievalTimings } from "./declare-turn-trace";
import { inWindow, resolveBackgroundWindow, resolveTimeWindow, type TimeWindow } from "./parse-time-window";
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
  /** The days before them read for background; else null. */
  background: TimeWindow | null;
  /** That newest day, when it was read in place of today; else null. */
  newest_day: string | null;
  timings: RetrievalTimings;
}

const NOTHING: DigestWindow = { entries: [], rankByMeaning: async () => [] };

async function rankQueries(digest: DigestWindow, queries: readonly string[]): Promise<(readonly MeaningHit[])[]> {
  const meaning: (readonly MeaningHit[])[] = [];
  for (const query of queries) meaning.push(await digest.rankByMeaning(query));
  return meaning;
}

export async function gatherStories(
  plan: StoryPlan, { limit, older = 0, today, settings }: {
    limit: number;
    /** Stories added from before the window, back to `background_days`. */
    older?: number;
    today: string;
    settings: BrowserChatSettings;
  },
  reader: DigestReader,
): Promise<GatheredStories> {
  const spent = { windows_ms: 0, rank_ms: 0, days_ms: 0 };
  async function timed<T>(part: keyof typeof spent, work: () => Promise<T>): Promise<T> {
    const started = performance.now();
    try {
      return await work();
    } finally {
      spent[part] += performance.now() - started;
    }
  }
  const read = new Map<string, Promise<PublishedDay | null>>();
  // Candidates share days, so each day is read once.
  const readDay = (date: string) => {
    const day = read.get(date) ?? reader.readDay(date);
    read.set(date, day);
    return day;
  };
  const readWindow = (days: TimeWindow) => timed("windows_ms", () => reader.readWindow(days));
  const rank = (digest: DigestWindow) => timed("rank_ms", () => rankQueries(digest, plan.queries));
  let { window } = plan;
  let newest_day: string | null = null;
  let digest = window ? await readWindow(window) : NOTHING;
  // Until the day's first publication, "today" means the newest published day.
  if (window?.from === today && !digest.entries.some(entry => inWindow(entry.date, window))) {
    const recent = await readWindow(resolveTimeWindow([], today, settings)!);
    newest_day = recent.entries.map(entry => entry.date).filter(date => date < today).sort().at(-1) ?? null;
    if (newest_day) [digest, window] = [recent, { from: newest_day, to: newest_day }];
  }
  const meaning = await rank(digest);
  const days = plan.kind === "overview"
    ? await timed("days_ms", () => readNewestDays(digest.entries, window, limit, readDay))
    : [];
  const selection = selectStories({ ...plan, window }, { meaning, entries: digest.entries, days }, { limit, settings });
  const picked = [...selection.stories];
  const background = older > 0 && window ? resolveBackgroundWindow(window, today, settings.background_days) : null;
  if (background) {
    const past = await readWindow(background);
    picked.push(...selectStories(
      { ...plan, window: background, cited: [] },
      { meaning: await rank(past), entries: past.entries, days: [] },
      { limit: older, settings },
    ).stories);
  }
  // Read at once: one after another, a fortnight of days takes seconds.
  await timed("days_ms", () => Promise.all([...new Set(picked.map(one => one.date))].map(readDay)));
  const stories: GatheredStory[] = [];
  for (const { date, item_id, score } of picked) {
    const item = (await readDay(date))?.items.find(one => one.item_id === item_id);
    // A story its day no longer holds is left out.
    if (!item) continue;
    const { title, summary, source_name, source_id, published_at, same_story_as = null } = item;
    stories.push({ date, item_id, score, title, summary, source_name, source_id, published_at, same_story_as });
  }
  const timings = {
    windows_ms: Math.round(spent.windows_ms), rank_ms: Math.round(spent.rank_ms),
    days_ms: Math.round(spent.days_ms), days_read: read.size,
  };
  return { count: selection.count, stories, window, background, newest_day, timings };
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
