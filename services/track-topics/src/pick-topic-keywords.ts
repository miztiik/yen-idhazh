/** Which words name each topic, as BERTopic's KeyBERTInspired and then maximal marginal relevance keep them? */
import { cosine, meanVector } from "./compare-vectors";

export type Keyword = [term: string, similarity: number];

/** Maximal marginal relevance: each next word is near `document` and far from the words already chosen. */
export function selectDiverse(
  document: readonly number[], words: readonly (readonly number[])[], diversity: number, count: number,
): number[] {
  const relevance = words.map(word => cosine(word, document));
  const best = (scores: readonly number[], rows: readonly number[]) =>
    rows.reduce((top, row) => scores[row]! > scores[top]! ? row : top);
  let left = words.map((_, index) => index);
  if (left.length === 0 || count <= 0) return [];
  const chosen = [best(relevance, left)];
  left = left.filter(index => index !== chosen[0]);
  const overlap = relevance.map((_, index) => cosine(words[index]!, words[chosen[0]!]!));
  while (chosen.length < count && left.length > 0) {
    const scores = relevance.map((value, index) => (1 - diversity) * value - diversity * overlap[index]!);
    const next = best(scores, left);
    chosen.push(next);
    left = left.filter(index => index !== next);
    for (const index of left) overlap[index] = Math.max(overlap[index]!, cosine(words[index]!, words[next]!));
  }
  return chosen;
}

/**
 * Per topic, the `topN` candidate words closest to the mean vector of its representative stories, closest
 * first. A "" candidate competes like a word, so a topic short of words keeps fewer of them.
 */
export async function pickTopicKeywords(input: {
  candidates: ReadonlyMap<number, readonly string[]>;
  representatives: ReadonlyMap<number, readonly (readonly number[])[]>;
  topN: number;
  diversity: number;
  embed(texts: string[]): Promise<number[][]>;
}): Promise<Map<number, Keyword[]>> {
  const vocabulary = [...new Set([...input.candidates.values()].flat())];
  const embedded = vocabulary.length === 0 ? [] : await input.embed(vocabulary);
  const vectorOf = new Map(vocabulary.map((word, index) => [word, embedded[index]!]));

  const keywords = new Map<number, Keyword[]>();
  for (const [topic, candidates] of input.candidates) {
    const centre = meanVector(input.representatives.get(topic)!);
    const nearest = candidates.map((word, order) => ({ word, order, similarity: cosine(centre, vectorOf.get(word)!) }))
      .sort((a, b) => b.similarity - a.similarity || a.order - b.order)
      .slice(0, input.topN)
      .map(({ word, similarity }): Keyword => [word, similarity]);
    keywords.set(topic, await keepDiverse(nearest, input.topN, input.diversity, vectorOf, input.embed));
  }
  return keywords;
}

/**
 * BERTopic's MMR step: keep `count` of the given words, chosen against the text they join into, in their
 * given order. KeyBERTInspired hands over no more than `count`, so today it keeps every word.
 */
async function keepDiverse(
  keywords: Keyword[], count: number, diversity: number,
  vectorOf: ReadonlyMap<string, readonly number[]>, embed: (texts: string[]) => Promise<number[][]>,
): Promise<Keyword[]> {
  if (keywords.length <= count) return keywords;
  const words = keywords.map(([word]) => word);
  const [document] = await embed([words.join(" ")]);
  const chosen = new Set(selectDiverse(document!, words.map(word => vectorOf.get(word)!), diversity, count)
    .map(index => words[index]!));
  return keywords.filter(([word]) => chosen.has(word));
}
