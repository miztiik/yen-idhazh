/** Bound each bucket and slice without losing existing feedback rules. */
import { expect, test } from "bun:test";
import { allocateStoryDraw, cutStoryDrawGrid } from "../src/story-draw/cut-story-draw-grid";
import { DrawKnobs } from "../src/story-draw/declare-story-draw";

test.each([
  ["a sparse tail", 2, [20, 20, 20, 20], 10],
  ["empty thin slices", 0, [1, 20, 0, 0], 4],
] as const)("stays within bucket and slice limits with %s", (_, tail, thinPools, thinDraws) => {
  const draw = DrawKnobs.parse({
    pair_budget: 50, slice_width: 0.01, thin_band_half_width: 0.02, coarse_slice_width: 0.04,
    bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 1, fully_similar: 1 },
    slice_overflow_factor: 1, min_pairs_per_slice: 2, thresholds_lookback_days: 14,
  });
  const grid = cutStoryDrawGrid(0.70, 0.85, draw);
  let thinIndex = 0;
  const pools = grid.slices.map(({ bucket }) =>
    bucket === "fully_dissimilar" ? tail : bucket === "lower_thin" ? thinPools[thinIndex++]! : 0);
  const { takes } = allocateStoryDraw(grid, pools, draw, []);
  const lowerTakes = takes.filter((_, i) => grid.slices[i]!.bucket === "lower_thin");
  // Equal weights give the four lower slices ten draws together: at most three per slice.
  expect(lowerTakes).toHaveLength(thinPools.length);
  expect(Math.max(...lowerTakes)).toBeLessThanOrEqual(3);
  expect(takes.every((count, i) => count <= pools[i]!)).toBe(true);
  expect(lowerTakes.reduce((sum, count) => sum + count, 0)).toBe(thinDraws);
  expect(takes.reduce((sum, count) => sum + count, 0)).toBe(thinDraws + tail);
});

test("breaks exact midpoint ties toward the lower slice without donating a reserved target", () => {
  const draw = DrawKnobs.parse({
    pair_budget: 22, slice_width: 0.01, thin_band_half_width: 0.02, coarse_slice_width: 0.04,
    bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 7, fully_similar: 1 },
    upper_slice_edge_ratio: 0.25, slice_overflow_factor: 1.5, min_pairs_per_slice: 2, thresholds_lookback_days: 14,
  });
  const grid = cutStoryDrawGrid(0.71, 0.804, draw);
  const pools = grid.slices.map(slice => slice.bucket === "upper_thin" ? 20 : 0);
  const upperTakes = (takes: number[]) => takes.filter((_, i) => pools[i]);
  const normal = allocateStoryDraw(grid, pools, draw, []);
  expect(upperTakes(normal.takes)).toEqual([3, 4, 4, 3]);

  const shifted = allocateStoryDraw(grid, pools, draw, [
    [{ bucket: "upper_thin", low: 0.794, high: 0.814 }, 0.804],
    [{ bucket: "upper_thin", low: 0.804, high: 0.814 }, 0.804],
  ]);
  expect(upperTakes(shifted.takes)).toEqual([2, 6, 4, 2]);
  expect(shifted.outcomes).toEqual(["applied", "no_movable_slots"]);

  const touching = allocateStoryDraw(grid, pools, draw, [[{ bucket: "upper_thin", low: 0.824, high: 0.9 }, 0.804]]);
  expect(touching).toEqual({ takes: normal.takes, outcomes: ["no_eligible_target"] });
});
