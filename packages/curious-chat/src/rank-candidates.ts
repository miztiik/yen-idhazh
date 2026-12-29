/** Which candidate stories does the model read, and does any of them score as answering the question? */
import type { StoryRef } from "./count-headline-matches";
import type { Judges } from "./load-helper-models";
import { contentStems } from "./split-words";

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
}

export const storyKey = (story: StoryRef) => `${story.date}/${story.item_id}`;

/** How much two stories say the same thing: the share of their words they hold in common. */
const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  const shared = [...a].filter(word => b.has(word)).length;
  return shared === 0 ? 0 : shared / (a.size + b.size - shared);
};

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
  { relevance, words, lambda }: {
    relevance: (one: T) => number; words: (one: T) => ReadonlySet<string>; lambda: number;
  },
): T[] {
  const left = [...pool];
  while (chosen.length < keep && left.length > 0) {
    const value = (one: T) => lambda * relevance(one)
      - (1 - lambda) * Math.max(0, ...chosen.map(other => overlap(words(one), words(other))));
    const values = left.map(value);
    chosen.push(...left.splice(values.indexOf(Math.max(...values)), 1));
  }
  return chosen;
}

/**
 * At most `keep` stories that reach `floor`, chosen for relevance and for saying what the others do
 * not; else the best `weakKeep`. The stories the last answer cited keep their place in at most half
 * the slots, however the follow-up's words score them. Without a reranker the retrieval order stands.
 */
export async function rankCandidates<T extends Candidate>(
  query: string, candidates: readonly T[], judges: Judges | null,
  { keep, charsMax, cited, floor, weakKeep, lambda, stop }: {
    keep: number; charsMax: number; cited: readonly StoryRef[]; floor: number; weakKeep: number;
    /** 1 takes stories by relevance alone; lower favours one that says what the chosen ones do not. */
    lambda: number;
    /** Words that say nothing, left out of the overlap between stories. */
    stop: ReadonlySet<string>;
  },
): Promise<Ranked<T>> {
  let logits: Map<string, number> | null = null;
  if (judges && candidates.length > 0) {
    const scores = await judges.relevance(
      query, candidates.map(one => `${one.title}\n${one.summary.slice(0, charsMax)}`));
    logits = new Map(candidates.map((one, at) => [storyKey(one), scores[at]!]));
  }
  const ordered = logits ? [...candidates].sort((a, b) => logits.get(storyKey(b))! - logits.get(storyKey(a))!)
    : candidates;
  const seen = new Set<string>();
  const unique = ordered.filter(one => !seen.has(one.item_id) && Boolean(seen.add(one.item_id)));
  const wanted = new Set(cited.map(storyKey));
  const followed = unique.filter(one => wanted.has(storyKey(one))).slice(0, Math.ceil(keep / 2));
  if (!logits) return { kept: oneTellingEach([...followed, ...unique], keep), weak: false, logits };

  const logit = (one: T) => logits.get(storyKey(one))!;
  const answering = unique.filter(one => !followed.includes(one) && logit(one) >= floor);
  // Relevance from 0 at the floor to 1 at the best story, so overlap weighs against a comparable scale.
  const span = Math.max(Number.EPSILON, ...answering.map(one => logit(one) - floor));
  const held = new Map(unique.map(one =>
    [one, contentStems(`${one.title} ${one.summary.slice(0, charsMax)}`, stop)]));
  const kept = pickDiverse([...followed], answering, keep,
    { relevance: one => (logit(one) - floor) / span, words: one => held.get(one)!, lambda });
  return kept.length > 0
    ? { kept, weak: false, logits }
    : { kept: oneTellingEach(unique, weakKeep), weak: unique.length > 0, logits };
}
