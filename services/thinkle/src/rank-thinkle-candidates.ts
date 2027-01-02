/** Which of one day's stories does Thinkle offer the model, and in what order? */
import type { HotStories } from "@idhazh/common-contracts";
import type { ThinkleFactor, ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import type { DayStory, ThinkleCandidate, ThinkleRanking } from "./declare-thinkle-contracts";

const HOUR_MS = 3_600_000;

type Event = Readonly<{ id: string; name: string }>;
type Offered = Omit<ThinkleCandidate, "rank">;
type Scored = Readonly<{ story: DayStory; factors: ThinkleCandidate["factors"]; score: number }>;

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How many of the listed words the text uses; a listed word ending in "*" is a word's start. */
function countListed(text: string, listed: readonly string[]): number {
  const words = wordsOf(text);
  return listed.filter(entry => entry.endsWith("*")
    ? words.some(word => word.startsWith(entry.slice(0, -1)))
    : words.includes(entry)).length;
}

function readText(story: DayStory, fields: readonly ("title" | "summary")[], summaryChars: number): string {
  return fields.map(field => field === "title" ? story.title : story.summary.slice(0, summaryChars)).join(" ");
}

const otherNewsrooms = (story: DayStory): number =>
  Math.max(story.also_covered_by ?? 0, (story.story_newsrooms ?? 1) - 1);

function measureFactor(factor: ThinkleFactor, story: DayStory, summaryChars: number): number {
  switch (factor.kind) {
    case "coverage":
      return Math.min(1, Math.log2(1 + otherNewsrooms(story)) / Math.log2(1 + factor.full_at));
    case "words":
      return Math.min(1, countListed(readText(story, factor.fields, summaryChars), factor.words) / factor.full_at);
    case "choice": {
      const held = story[factor.field] ?? "";
      return Object.hasOwn(factor.values, held) ? factor.values[held]! : factor.otherwise;
    }
    case "pattern":
      return new RegExp(factor.pattern, "u").test(readText(story, factor.fields, summaryChars)) ? 1 : 0;
  }
}

function scoreStory(story: DayStory, settings: ThinkleSettings): Scored {
  const factors = settings.factors.map(factor =>
    ({ name: factor.name, value: measureFactor(factor, story, settings.summary_chars_read) }));
  const total = settings.factors.reduce((sum, factor) => sum + factor.weight, 0);
  const score = settings.factors.reduce((sum, factor, index) => sum + factor.weight * factors[index]!.value, 0) / total;
  return { story, factors, score: Math.min(1, score) };
}

/** The order the model reads the day in: widest coverage first, then newest. Factor scores do not choose. */
function offeredFirst(left: Scored, right: Scored): number {
  return otherNewsrooms(right.story) - otherNewsrooms(left.story)
    || (Date.parse(right.story.published_at ?? "") || 0) - (Date.parse(left.story.published_at ?? "") || 0)
    || (left.story.item_id < right.story.item_id ? -1 : 1);
}

function headlineOverlap(left: string, right: string): number {
  const first = new Set(wordsOf(left));
  const second = new Set(wordsOf(right));
  const shared = [...first].filter(word => second.has(word)).length;
  return shared === 0 ? 0 : shared / (first.size + second.size - shared);
}

function isSetAside(
  story: DayStory, headlines: readonly string[], recentPicks: readonly string[], settings: ThinkleSettings,
): boolean {
  const { exclusions } = settings;
  return story.same_story_as !== null
    || exclusions.bands.includes(story.band)
    || story.summary.length < exclusions.min_summary_chars
    || exclusions.words.some(list => countListed(readText(story, list.fields, settings.summary_chars_read), list.words) > 0)
    || headlines.some(headline => recentPicks.some(pick => headlineOverlap(headline, pick) >= settings.repeat_overlap));
}

/** The day's stories that belong to a hot event; a stale list groups nothing. */
function readEvents(hot: HotStories | null, date: string, nowMs: number): Map<string, Event> {
  if (hot === null || nowMs - Date.parse(hot.counted_at) > hot.stale_after_hours * HOUR_MS) return new Map();
  const names = new Map(hot.entries.filter(entry => entry.kind === "event").map(entry => [entry.entry_id, entry.name]));
  return new Map(hot.stories.flatMap(story => {
    const name = names.get(story.entry_id);
    return story.date === date && name !== undefined ? [[story.item_id, { id: story.entry_id, name }] as const] : [];
  }));
}

/** One offer a story, except that a hot event's stories make one offer under its name. */
function groupEvents(ranked: readonly Scored[], events: Map<string, Event>, settings: ThinkleSettings): Offered[] {
  const offered: Offered[] = [];
  const byEvent = new Map<string, Offered>();
  for (const { story, factors, score } of ranked) {
    const event = events.get(story.item_id);
    let item = event === undefined ? undefined : byEvent.get(event.id);
    if (item === undefined) {
      item = {
        item_id: story.item_id, title: event?.name ?? story.title, event_id: event?.id ?? null, also: [],
        story: story.summary.slice(0, settings.story_chars), factors, score,
      };
      offered.push(item);
      if (event !== undefined) byEvent.set(event.id, item);
    }
    if (event !== undefined && story.title !== event.name && item.also.length < settings.also_headlines) {
      item.also.push(story.title);
    }
  }
  return offered;
}

function keepDistinct(offered: readonly Offered[], settings: ThinkleSettings): Offered[] {
  const { shared_words, min_word_letters } = settings.diversity;
  const taken: { item: Offered; words: Set<string> }[] = [];
  for (const item of offered) {
    const words = new Set(wordsOf(item.title).filter(word => word.length >= min_word_letters));
    if (taken.some(held => [...words].filter(word => held.words.has(word)).length >= shared_words)) continue;
    taken.push({ item, words });
  }
  return taken.map(held => held.item);
}

export function rankThinkleCandidates(input: {
  date: string;
  items: readonly DayStory[];
  hot: HotStories | null;
  nowMs: number;
  recentPicks: readonly string[];
  settings: ThinkleSettings;
}): ThinkleRanking {
  const { settings } = input;
  const events = readEvents(input.hot, input.date, input.nowMs);
  const eligible = input.items.filter(story => {
    const event = events.get(story.item_id);
    const headlines = event === undefined ? [story.title] : [story.title, event.name];
    return !isSetAside(story, headlines, input.recentPicks, settings);
  });
  const ranked = eligible.map(story => scoreStory(story, settings)).sort(offeredFirst);
  return {
    items_in_day: input.items.length,
    items_set_aside: input.items.length - eligible.length,
    items_eligible: eligible.length,
    candidates: keepDistinct(groupEvents(ranked, events, settings), settings)
      .map((candidate, index) => ({ ...candidate, rank: index + 1 })),
  };
}
