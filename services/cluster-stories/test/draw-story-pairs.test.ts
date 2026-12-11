/** Preserve the eligible canonical pool and the historical order of every selected slice. */
import { expect, test } from "bun:test";
import { ClusterDeadlineError, ClusterInputError } from "../src/cluster-errors";
import { DrawStoryPairsRequest, Recipe, RecipeIdentity } from "../src/declare-cluster-contracts";
import type { Placement } from "../src/declare-cluster-contracts";
import { drawStoryPairs } from "../src/draw-story-pairs";
import type { RepresentedWindow } from "../src/represent-articles";

const date = "2026-12-06";
const recipe = Recipe.parse({
  version: "2026-12-11",
  changelog: [{ version: "2026-12-11", change: "Choose the test scorer." }],
  representation: "headline-summary", vector_format: "float",
  encoder_preset_file: "config/text-encoder/presets/story-scorer.json",
  policy: { floor_min: 0.853, use_title_vectors: false }, group_identical_titles: false,
  window_hours: 36, inactivity_hours: 36, time_weight: 0, histogram_bins: 4,
  draw: {
    pair_budget: 7, slice_width: 0.05, thin_band_half_width: 0.05, coarse_slice_width: 0.2,
    bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 1, fully_similar: 1 },
    thresholds_lookback_days: 14,
  },
});
const identity = RecipeIdentity.parse({
  recipe_sha256: "a".repeat(64),
  encoder: {
    model_id: "team/story-scorer", revision: "b".repeat(40), preset_sha256: "c".repeat(64),
    runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 1024,
  },
});

function placement(id: string, address: string, outlet: string, day = date): Placement {
  return { day, article: {
    item_id: `article-${id}`, vertical: "article", source_url: `https://news.example/${address}`,
    source_id: `feed-${id}`, source_name: outlet,
    title: "A headline", summary: "A complete published summary.",
    published_at: `${day}T12:00:00Z`, time_source: "feed", band: "high",
    truncated: false, rank_score: null, introduced_by_run: 1, carried_by: 1,
  } };
}

function windowWith(entries: [Placement, number[]][]) {
  const articles = entries.map(([one]) => one);
  const request = DrawStoryPairsRequest.parse({
    date, cutoff: `${date}T23:59:59Z`, run_id: "2026-12-07-1000", attempt: 1,
    articles, lower_threshold: 0.25, gaps: [],
  });
  const represented: RepresentedWindow = {
    articles, fullVectors: new Map(entries.map(([one, vector]) => [one.article.item_id, vector])),
    titleVectors: new Map(), skips: [],
  };
  return { request, represented };
}

test("counts each eligible pair of addresses once, preferring today's copy and then first item IDs", () => {
  const earlier = "2026-12-05";
  const { request, represented } = windowWith([
    [placement("04", "repeated-a", "A"), [1, 0]],
    [placement("05", "repeated-c", "B", earlier), [-1, 0]],
    [placement("02", "today-b", "B"), [1, 0]],
    [placement("06", "older-d", "A", earlier), [-1, 0]],
    [placement("03", "repeated-c", "B", earlier), [0, 1]],
    [placement("01", "repeated-a", "Archive", earlier), [-1, 0]],
  ]);
  const result = drawStoryPairs({ ...request, gaps: [
    { interval: { bucket: "upper_thin", low: 0.803, high: 0.903 }, reference: 0.853 },
    { interval: { bucket: "fully_similar", low: 0.903, high: 1 }, reference: 0.95 },
  ] }, represented, recipe, identity, Infinity);
  expect(result.histogram).toEqual({
    stamp: identity.recipe_sha256, edges: [-1, -0.5, 0, 0.5, 1], counts: [1, 0, 1, 1],
  });
  expect(result.pairs.map(({ left, right, score }) => [left, right, score])).toEqual([
    ["article-02", "article-04", 1],
    ["article-02", "article-06", -1],
    ["article-03", "article-04", 0],
  ]);
  expect(result.feedback_outcomes).toEqual(["no_eligible_target", "no_movable_slots"]);
  expect(result.sampling.feedback_source).toBeNull();
});

test("keeps the historical draw order and deal indices even when placements arrive reversed", () => {
  const { request, represented } = windowWith([
    [placement("01", "hub", "A"), [1, 0]],
    [placement("02", "negative", "B"), [-1, 0]],
    [placement("03", "orthogonal", "B"), [0, 1]],
    [placement("04", "first-positive", "B"), [1, 0]],
    [placement("05", "second-positive", "B"), [1, 0]],
  ]);
  const result = drawStoryPairs(request, represented, recipe, identity, Infinity);
  expect(result.pairs.map(one => [one.right, one.bucket, one.slice_pairs_available,
    one.slice_pairs_judged, one.slice_rank, one.deal_index])).toEqual([
    ["article-05", "fully_similar", 2, 1, 0, 2],
    ["article-03", "fully_dissimilar", 2, 2, 0, 0],
    ["article-02", "fully_dissimilar", 2, 2, 1, 1],
  ]);
  expect(result.histogram.counts).toEqual([1, 0, 1, 2]);
  const reversed = [...represented.articles].reverse();
  expect(drawStoryPairs({ ...request, articles: reversed }, { ...represented, articles: reversed },
    recipe, identity, Infinity)).toEqual(result);
});

test("refuses an expired draw or an overlapping sampling band through the correct error", () => {
  const { request, represented } = windowWith([]);
  expect(() => drawStoryPairs(request, represented, recipe, identity, performance.now())).toThrow(ClusterDeadlineError);
  expect(() => drawStoryPairs({ ...request, lower_threshold: 0.84 }, represented, recipe, identity, Infinity))
    .toThrow(ClusterInputError);
});
