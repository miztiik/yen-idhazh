/** Which sentences of the chosen stories does the model read? */
import type { Evidence } from "./declare-turn-trace";
import type { Judges } from "./load-helper-models";
import { splitSentences } from "./split-sentences";

export interface EvidenceStory {
  title: string;
  summary: string;
}

// An overview reads how each story opens rather than what answers a question.
const OPENING = 2;

/** The summary's opening sentences within `charsMax`, each whole, so none is quoted cut short. */
export function wholeSentences(summary: string, charsMax: number): string[] {
  // A space joins each sentence to the one before it, so the first brings none.
  let used = -1;
  return splitSentences(summary).filter((text, at) => (used += text.length + 1) <= charsMax || at === 0);
}

/**
 * The `count` sentences the reranker finds closest to the question, at least one from each story, in
 * the stories' own order. Without a question to rank against, or a reranker, each story's opening.
 */
export async function selectEvidence(
  query: string | null, stories: readonly EvidenceStory[], judges: Judges | null,
  { count, floor, charsMax }: { count: number; floor: number; charsMax: number },
): Promise<Evidence[]> {
  const sentences = stories.flatMap((story, at) => wholeSentences(story.summary, charsMax)
    .map((text, order) => ({ story: at + 1, order, text, title: story.title })));
  if (query === null || judges === null) {
    return sentences.filter(one => one.order < OPENING).map(({ story, text }) => ({ story, text, score: null }));
  }
  const scores = await judges.relevance(query, sentences.map(one => `${one.title}. ${one.text}`));
  const scored = sentences.map((one, at) => ({ ...one, score: scores[at]! }));
  const best = [...scored].sort((a, b) => b.score - a.score);
  const firsts = stories.map((_, at) => best.find(one => one.story === at + 1)).filter(one => one !== undefined);
  const rest = best.filter(one => !firsts.includes(one) && one.score >= floor);
  const chosen = new Set([...firsts, ...rest].slice(0, Math.max(count, firsts.length)));
  return scored.filter(one => chosen.has(one)).map(({ story, text, score }) => ({ story, text, score }));
}
