/** Advice uses slice edges anchored to the actual merge floor. */
import { expect, test } from "bun:test";
import { cutStoryDrawGrid } from "@idhazh/common-contracts/story-draw/grid";

test("anchors the upper review slices on an off-grid merge floor", () => {
  const draw = {
    pair_budget: 22, slice_width: 0.01, thin_band_half_width: 0.02, coarse_slice_width: 0.04,
    bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 7, fully_similar: 1 },
    lower_slice_edge_ratio: null, upper_slice_edge_ratio: 0.25, slice_overflow_factor: 1.5,
    min_pairs_per_slice: 2, thresholds_lookback_days: 14,
  };
  const grid = cutStoryDrawGrid(0.71, 0.853, draw);
  const upper = grid.slices.filter(slice => slice.bucket === "upper_thin");
  expect(upper.map(slice => [slice.low, slice.high])).toEqual([
    [0.833, 0.843], [0.843, 0.853], [0.853, 0.863], [0.863, 0.873],
  ]);
});
