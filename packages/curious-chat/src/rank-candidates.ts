/** Which candidate stories does the model read, and is any of them relevant enough to answer from? */
import type { StoryRef } from "./count-headline-matches";
import type { Judges } from "./load-helper-models";

export interface Candidate extends StoryRef {
  title: string;
  summary: string;
  /** The story this one tells again, when the day says so. */
  same_story_as: string | null;
}

export interface Ranked<T extends Candidate> {
  /** Best first, one telling of each story, at most `keep`; a follow-up's cited stories lead. */
  kept: T[];
  /** How many of `kept` the last answer cited. */
  followed: number;
  /** Each candidate's logit by date and item id; null when the reranker did not run. */
  logits: Map<string, number> | null;
}

export const storyKey = (story: StoryRef) => `${story.date}/${story.item_id}`;

/**
 * Without a reranker the retrieval order stands. The stories the last answer cited keep their place
 * in at most half the slots, however the follow-up's words score them.
 */
export async function rankCandidates<T extends Candidate>(
  query: string, candidates: readonly T[], judges: Judges | null,
  { keep, charsMax, cited }: { keep: number; charsMax: number; cited: readonly StoryRef[] },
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
  const kept: T[] = [];
  for (const one of [...followed, ...ordered]) {
    const story = one.same_story_as ?? one.item_id;
    if (told.has(story) || told.has(one.item_id)) continue;
    told.add(story);
    kept.push(one);
    if (kept.length === keep) break;
  }
  return { kept, followed: kept.filter(one => wanted.has(storyKey(one))).length, logits };
}

/** True when the reranker ran and found nothing near the question, and no cited story carries it. */
export const nothingNear = <T extends Candidate>({ kept, followed, logits }: Ranked<T>, floor: number) =>
  kept.length === 0 || (followed === 0 && logits !== null && kept.every(one => logits.get(storyKey(one))! < floor));
