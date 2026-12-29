/** Which candidate stories does the model read, and does any of them score as answering the question? */
import type { StoryRef } from "./count-headline-matches";
import type { Judges } from "./load-helper-models";

export interface Candidate extends StoryRef {
  title: string;
  summary: string;
  /** The story this one tells again, when the day says so. */
  same_story_as: string | null;
}

export interface Ranked<T extends Candidate> {
  /** Best first, one telling of each story; a follow-up's cited stories lead. */
  kept: T[];
  /** True when the reranker scored no story as answering, so only the best few are read. */
  weak: boolean;
  /** Each candidate's logit by date and item id; null when the reranker did not run. */
  logits: Map<string, number> | null;
}

export const storyKey = (story: StoryRef) => `${story.date}/${story.item_id}`;

/**
 * At most `keep` stories that reach `floor`, else the best `weakKeep`. The stories the last answer
 * cited keep their place in at most half the slots, however the follow-up's words score them.
 * Without a reranker the retrieval order stands.
 */
export async function rankCandidates<T extends Candidate>(
  query: string, candidates: readonly T[], judges: Judges | null,
  { keep, charsMax, cited, floor, weakKeep }: {
    keep: number; charsMax: number; cited: readonly StoryRef[]; floor: number; weakKeep: number;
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
  const wanted = new Set(cited.map(storyKey));
  const followed = ordered.filter(one => wanted.has(storyKey(one))).slice(0, Math.ceil(keep / 2));
  const told = new Set<string>();
  const best: T[] = [];
  for (const one of [...followed, ...ordered]) {
    const story = one.same_story_as ?? one.item_id;
    if (told.has(story) || told.has(one.item_id)) continue;
    told.add(story);
    best.push(one);
    if (best.length === keep) break;
  }
  if (!logits) return { kept: best, weak: false, logits };
  const answering = best.filter(one => wanted.has(storyKey(one)) || logits.get(storyKey(one))! >= floor);
  return answering.length > 0
    ? { kept: answering, weak: false, logits }
    : { kept: best.slice(0, weakKeep), weak: best.length > 0, logits };
}
