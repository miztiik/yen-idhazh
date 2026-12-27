/** Which stories best stand for each topic, sampled and compared as BERTopic picks its representative documents? */
import { mersenne } from "pure-rand/generator/mersenne";
import type { RandomGenerator } from "pure-rand/types/RandomGenerator";
import type { TermRow } from "./weigh-class-terms";

const length = (row: TermRow) => {
  let sum = 0;
  for (const value of row.values()) sum += value * value;
  return Math.sqrt(sum);
};

/** A whole number below `size`, drawn as NumPy's RandomState draws one: masked bits, redrawn until in range. */
function drawBelow(random: RandomGenerator, size: number): number {
  const max = size - 1;
  if (max === 0) return 0;
  const mask = 0xffffffff >>> Math.clz32(max);
  for (;;) {
    const value = (random.next() & mask) >>> 0;
    if (value <= max) return value;
  }
}

/**
 * Per topic, the distinct stories drawn in `sample` draws with replacement, most similar to the topic's
 * terms first. One seeded stream runs over the groups in topic order, unassigned (-1) included.
 */
export function rankRepresentativeStories(input: {
  documents: readonly string[];
  topics: readonly number[];
  classes: ReadonlyMap<number, TermRow>;
  weigh(text: string): TermRow;
  sample: number;
  seed: number;
}): Map<number, number[]> {
  const members = new Map<number, number[]>();
  input.topics.forEach((topic, index) => {
    const held = members.get(topic);
    if (held === undefined) members.set(topic, [index]);
    else held.push(index);
  });
  const random = mersenne(input.seed);
  const ranked = new Map<number, number[]>();
  for (const [topic, rows] of [...members].sort((a, b) => a[0] - b[0])) {
    const drawn = new Set<number>();
    for (let draw = 0; draw < input.sample; draw++) drawn.add(rows[drawBelow(random, rows.length)]!);
    if (topic < 0) continue;
    const terms = input.classes.get(topic)!;
    const termsLength = length(terms);
    const scored = [...drawn].map((index, order) => {
      const row = input.weigh(input.documents[index]!);
      let dot = 0;
      for (const [term, value] of row) dot += value * (terms.get(term) ?? 0);
      return { index, order, similarity: dot === 0 ? 0 : dot / (length(row) * termsLength) };
    });
    ranked.set(topic, scored.sort((a, b) => b.similarity - a.similarity || a.order - b.order).map(row => row.index));
  }
  return ranked;
}
