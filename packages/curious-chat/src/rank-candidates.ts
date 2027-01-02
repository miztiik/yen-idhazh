/** Which candidate stories does the model read, and does any of them score as answering the question? */
import type { StoryRef } from "./count-headline-matches";
import { BATCH, type Judges } from "./load-helper-models";
import { contentStems, overlap } from "./split-words";

export interface Candidate extends StoryRef {
  title: string;
  summary: string;
  /** The story this one tells again, when the day says so. */
  same_story_as: string | null;
}

export interface Ranked<T extends Candidate> {
  /** The chosen stories in the order chosen, the most relevant first; a follow-up's cited stories lead. */
  kept: T[];
  /** True when the reranker scored no story as answering, so only the best few are read. */
  weak: boolean;
  /** Each candidate's logit by date and item id; null when the reranker did not run. */
  logits: Map<string, number> | null;
  /** Each candidate's best logit against the searches; null when there were none. */
  searchLogits: Map<string, number> | null;
}

export const storyKey = (story: StoryRef) => `${story.date}/${story.item_id}`;

/** What the reranker reads of a story. */
export const passageOf = (story: Pick<Candidate, "title" | "summary">, charsMax: number) =>
  `${story.title}\n${story.summary.slice(0, charsMax)}`;

/** The first `keep` stories of `ordered`, one telling of each: what stands without a reranker. */
function oneTellingEach<T extends Candidate>(ordered: readonly T[], keep: number): T[] {
  const told = new Set<string>();
  const kept: T[] = [];
  for (const one of ordered) {
    const story = one.same_story_as ?? one.item_id;
    if (kept.length >= keep || told.has(story) || told.has(one.item_id)) continue;
    told.add(story);
    kept.push(one);
  }
  return kept;
}

/**
 * Grows `chosen` to `keep` stories by maximal marginal relevance: each next one scores best on
 * `lambda` of its relevance less the rest of its overlap with the closest story already chosen. So a
 * second report of an event is read when it adds something, and left out when it only repeats.
 */
function pickDiverse<T extends Candidate>(
  chosen: T[], pool: readonly T[], keep: number,
  { relevance, words, lambda, may }: {
    relevance: (one: T) => number; words: (one: T) => ReadonlySet<string>; lambda: number;
    /** Whether a story may join those chosen so far. */
    may: (one: T, chosen: readonly T[]) => boolean;
  },
): T[] {
  const left = [...pool];
  while (chosen.length < keep) {
    const open = left.filter(one => may(one, chosen));
    if (open.length === 0) break;
    const value = (one: T) => lambda * relevance(one)
      - (1 - lambda) * Math.max(0, ...chosen.map(other => overlap(words(one), words(other))));
    const values = open.map(value);
    const next = open[values.indexOf(Math.max(...values))]!;
    left.splice(left.indexOf(next), 1);
    chosen.push(next);
  }
  return chosen;
}

/**
 * At most `keep` stories that reach `floor` and come within `margin` of the best, chosen for relevance
 * and for saying what the others do not; else the best `weakKeep`. Once a story answers the question,
 * one a search scores at `search.keep` is read too, ranked at that score less `search.discount`; such
 * stories must reach `search.veto` against the question and take at most `search.share` of the places.
 * While a newer story answers, stories from before `older.before` take at most `older.share` of them.
 * The stories the last answer cited
 * keep their place in at most half the slots, however the follow-up's words score them. Without a
 * reranker the retrieval order stands.
 */
export async function rankCandidates<T extends Candidate>(
  query: string, candidates: readonly T[], judges: Judges | null,
  { keep, charsMax, cited, floor, margin, weakKeep, lambda, stop, search, older, signal }: {
    keep: number; charsMax: number; cited: readonly StoryRef[]; floor: number; weakKeep: number;
    /** A story scoring this far below the best one is not read. */
    margin: number;
    /** 1 takes stories by relevance alone; lower favours one that says what the chosen ones do not. */
    lambda: number;
    /** Words that say nothing, left out of the overlap between stories. */
    stop: ReadonlySet<string>;
    /** The model's searches beside the question. */
    search?: { queries: readonly string[]; keep: number; veto: number; discount: number; share?: number };
    /** Stories published before this UTC day are background. */
    older?: { before: string | null; share: number };
    /** A reader's stop, which ends the scoring between batches. */
    signal?: AbortSignal;
  },
): Promise<Ranked<T>> {
  let logits: Map<string, number> | null = null;
  let searchLogits: Map<string, number> | null = null;
  if (judges && candidates.length > 0) {
    const passages = candidates.map(one => passageOf(one, charsMax));
    // A batch is padded to its longest passage, so passages of like length are scored together.
    const byLength = passages.map((_, at) => at).sort((a, b) => passages[a]!.length - passages[b]!.length);
    const scoreAll = async (text: string) => {
      const scores = new Map<string, number>();
      for (let at = 0; at < byLength.length; at += BATCH) {
        signal?.throwIfAborted();
        const batch = byLength.slice(at, at + BATCH);
        const read = await judges.relevance(text, batch.map(one => passages[one]!));
        batch.forEach((one, place) => scores.set(storyKey(candidates[one]!), read[place]!));
      }
      return scores;
    };
    logits = await scoreAll(query);
    // A search with the words of the question, or of an earlier search, would rank nothing new.
    const wordsOf = (text: string) => [...contentStems(text, stop)].sort().join(" ");
    const asked = new Set([wordsOf(query)]);
    for (const text of search?.queries ?? []) {
      if (asked.has(wordsOf(text))) continue;
      asked.add(wordsOf(text));
      const scores = await scoreAll(text);
      searchLogits = new Map([...scores].map(([key, score]) => [key, Math.max(score, searchLogits?.get(key) ?? score)]));
    }
  }
  const logit = (one: T) => logits!.get(storyKey(one))!;
  const searched = (one: T) => searchLogits?.get(storyKey(one)) ?? Number.NEGATIVE_INFINITY;
  const best = (one: T) => Math.max(logit(one), searched(one) - (search?.discount ?? 0));
  const ordered = logits ? [...candidates].sort((a, b) => best(b) - best(a)) : candidates;
  const seen = new Set<string>();
  const unique = ordered.filter(one => !seen.has(one.item_id) && Boolean(seen.add(one.item_id)));
  const wanted = new Set(cited.map(storyKey));
  const followed = unique.filter(one => wanted.has(storyKey(one))).slice(0, Math.ceil(keep / 2));
  if (!logits) return { kept: oneTellingEach([...followed, ...unique], keep), weak: false, logits, searchLogits };

  const gated = unique.some(one => logit(one) >= floor);
  const near = Math.max(floor, ...unique.map(one => logit(one) - margin));
  const searchAdmits = (one: T) => gated
    && logit(one) >= (search?.veto ?? Number.NEGATIVE_INFINITY)
    && searched(one) >= (search?.keep ?? Number.POSITIVE_INFINITY);
  const answering = unique.filter(one => !followed.includes(one)
    && (logit(one) >= near || searchAdmits(one)));
  // Relevance from 0 at the floor to 1 at the best story, so overlap weighs against a comparable scale.
  const span = Math.max(Number.EPSILON, ...answering.map(one => best(one) - floor));
  const held = new Map(unique.map(one => [one, contentStems(passageOf(one, charsMax), stop)]));
  const value = { relevance: (one: T) => (best(one) - floor) / span, words: (one: T) => held.get(one)!, lambda };
  // A group's places are counted over the stories picked here, not the cited ones that keep theirs.
  const within = (group: (one: T) => boolean, share: number) => (one: T, chosen: readonly T[]) =>
    !group(one) || chosen.filter(other => !followed.includes(other) && group(other)).length < Math.ceil(keep * share);
  const searchOnly = within(one => logit(one) < near, search?.share ?? 1);
  const before = older?.before ?? null;
  const isOlder = (one: T) => before !== null && one.date < before;
  // While a newer story answers, older ones are only its background; when none does, they are the answer.
  const newerAnswers = answering.some(one => !isOlder(one) && logit(one) >= near);
  const background = within(isOlder, newerAnswers ? older?.share ?? 1 : 1);
  const kept = pickDiverse([...followed], answering, keep,
    { ...value, may: (one, chosen) => searchOnly(one, chosen) && background(one, chosen) });
  if (kept.length > 0) return { kept, weak: false, logits, searchLogits };
  const closest = oneTellingEach([...unique].sort((a, b) => logit(b) - logit(a)), weakKeep);
  return { kept: closest, weak: unique.length > 0, logits, searchLogits };
}
