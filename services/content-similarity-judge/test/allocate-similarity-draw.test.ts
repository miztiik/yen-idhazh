/** A held gap can move only unreserved draws inside its own score bucket. */
import { expect, test } from "bun:test";
import { allocateSimilarityDraw } from "../src/allocate-similarity-draw";
import { cutSimilarityGrid } from "../src/cut-similarity-grid";
import { compareHeadlines, storyKey } from "../src/compare-similarity-headlines";

test("cuts at an off-grid merge floor and moves only unreserved upper-band draws", () => {
  const draw = {
    pair_budget: 22, slice_width: 0.01, thin_band_half_width: 0.02, coarse_slice_width: 0.04,
    bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 7, fully_similar: 1 },
    lower_slice_edge_ratio: null, upper_slice_edge_ratio: 0.25, slice_overflow_factor: 1.5,
    min_pairs_per_slice: 2, thresholds_lookback_days: 14,
  };
  const grid = cutSimilarityGrid(0.71, 0.853, draw);
  const upper = grid.slices.filter(slice => slice.bucket === "upper_thin");
  expect(upper.map(slice => [slice.low, slice.high])).toEqual([
    [0.833, 0.843], [0.843, 0.853], [0.853, 0.863], [0.863, 0.873],
  ]);
  const pools = grid.slices.map(slice => slice.bucket === "upper_thin" ? 20 : 0);
  const takeUpper = (takes: number[]) => takes.filter((_, i) => grid.slices[i]!.bucket === "upper_thin");
  const normal = allocateSimilarityDraw(grid, pools, draw, []);
  expect(takeUpper(normal.takes)).toEqual([3, 4, 4, 3]);
  const shifted = allocateSimilarityDraw(grid, pools, draw, [[upper[1]!, 0.853]]);
  expect(shifted.applied).toBe(true);
  expect(takeUpper(shifted.takes)).toEqual([2, 6, 4, 2]);
  expect(shifted.takes.reduce((sum, count) => sum + count, 0)).toBe(14);
});

test("rounds headline figures to their coarser written precision without an integer tie bias", () => {
  const key = (figure: string) => storyKey(`Lake rises ${figure} metres`);
  expect(compareHeadlines(key("1.25"), key("1.2"))).toBe("match");
  expect(compareHeadlines(key("1.25"), key("1.3"))).toBe("clash");
  expect(compareHeadlines(key("1.25"), storyKey("Lake rises metres"))).toBeUndefined();
});
