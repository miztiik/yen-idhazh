/** How much does each term weigh in each topic, as BERTopic's class-based TF-IDF counts it? */
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { SplitTerms } from "./split-story-terms";

/** Term index to weight; only the terms a class or text uses. */
export type TermRow = ReadonlyMap<number, number>;

export type ClassWeights = {
  /** The vocabulary, so a term index reads back as its term. */
  terms: readonly string[];
  classes: TermRow[];
  /** One text's terms weighed with the classes' inverse frequencies. */
  weigh(text: string): TermRow;
};

/** The terms that at least `minDocuments` stories hold, in sorted order. */
export function buildVocabulary(documents: readonly string[], split: SplitTerms, minDocuments: number): string[] {
  const held = new Map<string, number>();
  for (const document of documents) {
    for (const term of new Set(split(document))) held.set(term, (held.get(term) ?? 0) + 1);
  }
  return [...held].filter(([, count]) => count >= minDocuments).map(([term]) => term).sort();
}

export function weighClassTerms(input: {
  /** One joined text per class: every story of a topic, or of the unassigned group. */
  classTexts: readonly string[];
  vocabulary: readonly string[];
  split: SplitTerms;
  weighting: TrackTopicsSettings["topics"]["ctfidf"];
}): ClassWeights {
  const { vocabulary, split, weighting } = input;
  const indexOf = new Map(vocabulary.map((term, index) => [term, index]));
  const count = (text: string) => {
    const counts = new Map<number, number>();
    for (const term of split(text)) {
      const index = indexOf.get(term);
      if (index !== undefined) counts.set(index, (counts.get(index) ?? 0) + 1);
    }
    return counts;
  };
  const counted = input.classTexts.map(count);

  const frequency = new Float64Array(vocabulary.length);
  let total = 0;
  for (const counts of counted) {
    for (const [index, value] of counts) {
      frequency[index]! += value;
      total += value;
    }
  }
  // The mean number of counted terms per class, cut to a whole number as BERTopic does.
  const average = Math.trunc(total / Math.max(1, counted.length));
  const inverse = frequency.map(seen => weighting.bm25_weighting
    ? Math.log(1 + (average - seen + 0.5) / (seen + 0.5)) : Math.log(average / seen + 1));

  const weighCounts = (counts: ReadonlyMap<number, number>): TermRow => {
    let sum = 0;
    for (const value of counts.values()) sum += value;
    return new Map([...counts].map(([index, value]) => {
      const share = value / sum;
      return [index, (weighting.reduce_frequent_words ? Math.sqrt(share) : share) * inverse[index]!];
    }));
  };
  return { terms: vocabulary, classes: counted.map(weighCounts), weigh: text => weighCounts(count(text)) };
}

/**
 * The `count` heaviest terms of a row, heaviest first, ties in vocabulary order. A place no term of
 * positive weight fills holds "", as BERTopic pads its candidate words.
 */
export function topTerms(row: TermRow, terms: readonly string[], count: number): string[] {
  const ranked = [...row].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, count);
  return Array.from({ length: count }, (_, at) => {
    const entry = ranked[at];
    return entry !== undefined && entry[1] > 0 ? terms[entry[0]]! : "";
  });
}
