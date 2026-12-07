/** Draw in the date-and-scorer hash order, deal by slice, then interleave output. */
import { allocateSimilarityDraw, type FeedbackGap } from "./allocate-similarity-draw";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { bisectRight, compareText, type DrawSlice } from "./declare-similarity-preparation";
import type { SliceGrid } from "./cut-similarity-grid";
import type { DrawKnobs } from "./read-similarity-preparation-settings";
import { SCORER_MODEL, type ScoredPair } from "./score-similarity-pool";
import { shaText } from "./similarity-digests";

export type DrawnPair = {
  pair: ScoredPair; slice: DrawSlice; available: number; judged: number; shard: number;
};

export function dealSimilarityDraw(pool: readonly ScoredPair[], grid: SliceGrid, draw: DrawKnobs, options: {
  date: string; shards: number; cosineWeight: number; gaps: readonly FeedbackGap[];
}): { drawn: DrawnPair[]; applied: boolean } {
  const { date, shards, cosineWeight, gaps } = options;
  const lows = grid.slices.map(slice => slice.low);
  const groups = grid.slices.map((): ScoredPair[] => []);
  for (const pair of pool) groups[Math.max(bisectRight(lows, pair.score) - 1, 0)]!.push(pair);
  const { takes, applied } = allocateSimilarityDraw(grid, groups.map(group => group.length), draw, gaps);
  const prefix = date + canonicalSimilarityJson({ scorer_model: SCORER_MODEL, cosine_weight: jsonFloat(cosineWeight) }, true);
  let dealt = 0;
  const chosen = groups.flatMap((group, index) => {
    const judged = takes[index]!;
    if (judged === 0) return [];
    return group.map(pair => ({ pair, order: shaText(prefix + pair.left + pair.right) }))
      .sort((a, b) => compareText(a.order, b.order)).slice(0, judged)
      .map(({ pair, order }, rank) => ({
        pair, order, rank, slice: grid.slices[index]!, available: group.length, judged, shard: dealt++ % shards,
      }));
  });
  chosen.sort((a, b) => (a.rank / a.judged) - (b.rank / b.judged) || compareText(a.order, b.order));
  return { drawn: chosen, applied };
}
