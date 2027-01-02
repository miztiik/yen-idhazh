/** Which pairs does a person rule on, heaviest first, so the first rulings narrow the ranges most? */
import { shaText } from "../similarity-digests";

export type QueueCandidate = { key: string; weight: number; folds: boolean; all_same: boolean };

/**
 * Pairs that fold at some line value under today's rules, unless every judge called them the same event. Heaviest
 * first; a hash of the key breaks ties.
 */
export function queueRulings(pairs: readonly QueueCandidate[], limit: number): string[] {
  return pairs.filter(pair => pair.folds && !pair.all_same)
    .map(pair => ({ ...pair, rank: shaText(`ruling-queue:${pair.key}`) }))
    .sort((a, b) => b.weight - a.weight || (a.rank < b.rank ? -1 : 1))
    .slice(0, limit)
    .map(pair => pair.key);
}
