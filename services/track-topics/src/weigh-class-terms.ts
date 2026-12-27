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

/** One text of a class and how much it counts. */
export type WeightedText = { text: string; weight: number };

export function weighClassTerms(input: {
  /** One per class: every story of a topic, or of the unassigned group, joined or each with its weight. */
  classTexts: readonly (string | readonly WeightedText[])[];
  vocabulary: readonly string[];
  split: SplitTerms;
  weighting: TrackTopicsSettings["topics"]["ctfidf"];
}): ClassWeights {
  const { vocabulary, split, weighting } = input;
  const indexOf = new Map(vocabulary.map((term, index) => [term, index]));
  const count = (text: string, weight = 1, counts = new Map<number, number>()) => {
    for (const term of split(text)) {
      const index = indexOf.get(term);
      if (index !== undefined) counts.set(index, (counts.get(index) ?? 0) + weight);
    }
    return counts;
  };
  const counted = input.classTexts.map(held => typeof held === "string" ? count(held)
    : held.reduce((counts, { text, weight }) => count(text, weight, counts), new Map<number, number>()));
  // How rare a term is does not depend on how current its stories are, so rarity counts every text once.
  const plain = input.classTexts.map((held, at) => typeof held === "string" ? counted[at]!
    : held.reduce((counts, { text }) => count(text, 1, counts), new Map<number, number>()));

  const frequency = new Float64Array(vocabulary.length);
  let total = 0;
  for (const counts of plain) {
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
      const share = sum === 0 ? 0 : value / sum;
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
