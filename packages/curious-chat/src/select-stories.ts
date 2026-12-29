/** Which stories does an answer to this question read? */
import { classifyQuestion, topicWords, type QuestionKind } from "./classify-question";
import { countHeadlineMatches, type HeadlineCount, type HeadlineEntry, type StoryRef } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import { inWindow, readDateWords, resolveTimeWindow, type TimeWindow } from "./parse-time-window";
import { headlineStems, stemWord, type Word } from "./split-words";

export type { HeadlineCount, HeadlineEntry, StoryRef };

export interface ChatTurn {
  question: string;
  /** The stories its answer cited. */
  cited: readonly StoryRef[];
}

export interface StoryPlan {
  kind: QuestionKind;
  /** Null when the named dates are out of reach. */
  window: TimeWindow | null;
  /** True when the question, or the one it points back to, names its days. */
  dated: boolean;
  /** Texts the caller ranks by meaning, date words removed. An overview and a count need none. */
  queries: string[];
  /** The topic words of each query. A count has one set and no query. */
  topics: Word[][];
  /** The last answer's cited stories, which a follow-up reads first. */
  cited: readonly StoryRef[];
}

export interface MeaningHit {
  entry: StoryRef;
  score: number;
}

/** The parts of a published day payload an overview reads. */
export interface DayStories {
  date: string;
  items: readonly { item_id: string; rank_score?: number | null; same_story_as?: string | null }[];
  leads?: readonly { item_id: string }[] | null;
}

export interface StorySources {
  /** One ranking per query, best first, already above the similarity floor. */
  meaning: readonly (readonly MeaningHit[])[];
  /** Month index entries covering the window. */
  entries: readonly HeadlineEntry[];
  /** Days of the window; only an overview reads them. */
  days: readonly DayStories[];
}

export interface PickedStory extends StoryRef {
  /** Rank score inside the ranking that placed it, or the day's rank_score for an overview; a count scores 0. */
  score: number;
}

export interface StorySelection {
  stories: PickedStory[];
  count: HeadlineCount | null;
}

export function planStories(
  question: string,
  { earlier, today, settings, rewrite, searches: planned = [], followUp = false }: {
    earlier: ChatTurn | null; today: string; settings: BrowserChatSettings; rewrite?: string;
    /** The model's searches, ranked beside the question's own words. */
    searches?: readonly string[];
    /** True for a question suggested under the last answer. */
    followUp?: boolean;
  },
): StoryPlan {
  const read = classifyQuestion(question, earlier !== null, settings);
  const { kind, topic, pointsBack } = followUp && earlier && read.kind === "question"
    ? { ...read, kind: "follow_up" as const, pointsBack: true }
    : read;
  const asked = readDateWords(question);
  const followed = pointsBack ? earlier : null;
  const before = followed ? readDateWords(followed.question) : null;
  // A question that points back and names no date keeps the previous question's dates.
  const dated = asked.periods.length === 0 && before ? before : asked;
  const named = resolveTimeWindow(dated.periods, today, settings);
  // What happened in a period is often reported after it, so a search for it reads up to today.
  const searched = kind === "question" || kind === "follow_up";
  const window = named && searched && dated.happened ? { from: named.from, to: today } : named;
  const plan = {
    kind, window, dated: dated.periods.length > 0, cited: kind === "follow_up" ? (followed?.cited ?? []) : [],
  };
  if (kind === "overview" || kind === "chat") return { ...plan, queries: [], topics: [] };
  if (kind === "count") {
    // "How many mention it?" counts the previous question's subject.
    const counted = topic.length === 0 && followed ? topicWords(followed.question, settings) : topic;
    return { ...plan, queries: [], topics: [counted] };
  }
  // A follow-up searches the new question alone, then with the one before it, so "what about India?"
  // keeps its subject. The model's query and searches are ranked beside the question's own words, never instead.
  const joined = before ? `${before.rest} ${asked.rest}` : null;
  const searches = [
    ...(joined !== null && topic.length === 0 ? [] : [{ text: asked.rest, topic }]),
    ...(joined === null ? [] : [{ text: joined, topic: topicWords(joined, settings) }]),
    ...(rewrite === undefined ? [] : [{ text: rewrite, topic: topicWords(rewrite, settings) }]),
    ...planned.map(text => ({ text, topic: topicWords(text, settings) })),
  ];
  return { ...plan, queries: searches.map(search => search.text), topics: searches.map(search => search.topic) };
}

export function selectStories(
  plan: StoryPlan, sources: StorySources, { limit, settings }: { limit: number; settings: BrowserChatSettings },
): StorySelection {
  const { window } = plan;
  const entries = sources.entries.filter(entry => inWindow(entry.date, window));
  if (plan.kind === "count") {
    const count = countHeadlineMatches(plan.topics[0] ?? [], entries, window);
    return { stories: count.matches.slice(0, limit).map(story => ({ ...story, score: 0 })), count };
  }
  if (plan.kind === "overview") return { stories: leadingStories(sources.days, window).slice(0, limit), count: null };

  const byMeaning = plan.topics.map((_, index) =>
    (sources.meaning[index] ?? []).map(hit => hit.entry).filter(story => inWindow(story.date, window)));
  const byWords = plan.topics.map(topic => rankByHeadlineWords(topic, entries));
  const ranked = settings.headline_words === "fuse"
    ? fuseRankings([...byMeaning, ...byWords], settings.fusion_k)
    : [...fuseRankings(byMeaning, settings.fusion_k), ...fuseRankings(byWords, settings.fusion_k)];
  // A story keeps the first place it takes.
  const found = new Map<string, PickedStory>();
  for (const story of ranked) if (!found.has(keyOf(story))) found.set(keyOf(story), story);
  const cited = new Map(plan.cited.map(({ date, item_id }) => {
    const key = keyOf({ date, item_id });
    return [key, found.get(key) ?? { date, item_id, score: 0 }];
  }));
  const fresh = [...found].filter(([key]) => !cited.has(key)).map(([, story]) => story);
  // Cited stories take at most half the places, rounded up, unless new matches run short.
  const held = [...cited.values()];
  const kept = held.slice(0, Math.ceil(limit / 2));
  return { stories: [...kept, ...fresh, ...held.slice(kept.length)].slice(0, limit), count: null };
}

const keyOf = (story: StoryRef) => `${story.date}/${story.item_id}`;

/** Headlines holding any topic word: rarer words weigh more, and newer days break ties. */
function rankByHeadlineWords(topic: readonly Word[], entries: readonly HeadlineEntry[]): HeadlineEntry[] {
  const wanted = [...new Set(topic.map(word => stemWord(word.text)))];
  if (wanted.length === 0) return [];
  const headlines = entries.map(entry => ({ entry, stems: headlineStems(entry.title) }));
  const weight = new Map(wanted.map(stem => [
    stem, Math.log(1 + headlines.length / Math.max(1, headlines.filter(headline => headline.stems.has(stem)).length)),
  ]));
  return headlines
    .map(({ entry, stems }) => ({
      entry, score: wanted.reduce((sum, stem) => sum + (stems.has(stem) ? weight.get(stem)! : 0), 0),
    }))
    .filter(ranked => ranked.score > 0)
    .sort((a, b) => b.score - a.score || b.entry.date.localeCompare(a.entry.date)
      || a.entry.item_id.localeCompare(b.entry.item_id))
    .map(ranked => ranked.entry);
}

/** Reciprocal rank fusion: a story earns 1 / (k + rank) from every ranking that holds it. */
function fuseRankings(rankings: readonly (readonly StoryRef[])[], k: number): PickedStory[] {
  const scores = new Map<string, PickedStory>();
  for (const ranking of rankings) {
    ranking.forEach(({ date, item_id }, index) => {
      const key = keyOf({ date, item_id });
      scores.set(key, { date, item_id, score: (scores.get(key)?.score ?? 0) + 1 / (k + index + 1) });
    });
  }
  return [...scores.values()].sort((a, b) =>
    b.score - a.score || b.date.localeCompare(a.date) || a.item_id.localeCompare(b.item_id));
}

/** Leads before everything else, newest day first, then the highest rank_score. */
function leadingStories(days: readonly DayStories[], window: TimeWindow | null): PickedStory[] {
  return days
    .filter(day => inWindow(day.date, window))
    .flatMap(day => {
      const leads = new Set((day.leads ?? []).map(lead => lead.item_id));
      // Another telling of a kept story is skipped unless the day leads with it.
      return day.items
        .filter(item => leads.has(item.item_id) || !item.same_story_as)
        .map(item => ({ date: day.date, item_id: item.item_id, score: item.rank_score ?? 0, lead: leads.has(item.item_id) }));
    })
    .sort((a, b) => Number(b.lead) - Number(a.lead) || b.date.localeCompare(a.date) || b.score - a.score)
    .map(({ date, item_id, score }) => ({ date, item_id, score }));
}
