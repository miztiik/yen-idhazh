/** Preserve the eligible canonical pool and the historical order of every selected slice. */
import { expect, test } from "bun:test";
import { ClusterDeadlineError, ClusterInputError } from "../src/cluster-errors";
import { DrawStoryPairsRequest, Recipe, RecipeIdentity } from "../src/declare-cluster-contracts";
import type { Placement } from "../src/declare-cluster-contracts";
import { drawStoryPairs } from "../src/draw-story-pairs";
import type { RepresentedWindow } from "../src/represent-articles";
import { prepareStoryClusterGuards, scoreStoryClusterPair, scoreStoryWindow } from "../src/score-story-window";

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
  score_sha256: "d".repeat(64),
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
    stamp: identity.score_sha256, edges: [-1, -0.5, 0, 0.5, 1], counts: [1, 0, 1, 1],
  });
  expect(result.pairs.map(({ left, right, score }) => [left, right, score])).toEqual([
    ["article-02", "article-04", 1],
    ["article-02", "article-06", -1],
    ["article-03", "article-04", 0],
  ]);
  expect(result.feedback_outcomes).toEqual(["no_eligible_target", "no_movable_slots"]);
  expect(result.sampling.feedback_source).toBeNull();
});

test("keeps the historical draw order, includes same-outlet folds, and stays invariant when placements arrive reversed", () => {
  const { request, represented } = windowWith([
    [placement("01", "hub", "A"), [1, 0]],
    [placement("02", "negative", "B"), [-1, 0]],
    [placement("03", "orthogonal", "B"), [0, 1]],
    [placement("04", "first-positive", "B"), [1, 0]],
    [placement("05", "second-positive", "B"), [1, 0]],
  ]);
  const result = drawStoryPairs(request, represented, recipe, identity, Infinity);
  expect(result.pairs.map(one => [
    one.left, one.right, one.bucket, one.decision_stratum,
    one.slice_pairs_available, one.slice_pairs_judged, one.slice_rank, one.deal_index,
  ])).toEqual([
    ["article-01", "article-05", "fully_similar", "accepted_merge", 3, 2, 0, 2],
    ["article-01", "article-03", "fully_dissimilar", "random_noncandidate", 2, 2, 0, 0],
    ["article-01", "article-02", "fully_dissimilar", "random_noncandidate", 2, 2, 1, 1],
    ["article-04", "article-05", "fully_similar", "same_outlet_fold", 3, 2, 1, 3],
  ]);
  // Cross-outlet score histogram stays strictly comparable with historical baselines.
  expect(result.histogram.counts).toEqual([1, 0, 1, 2]);
  const reversed = [...represented.articles].reverse();
  expect(drawStoryPairs({ ...request, articles: reversed }, { ...represented, articles: reversed },
    recipe, identity, Infinity)).toEqual(result);
});

test("stratifies across accepted_merge, title_relaxed_merge, same_outlet_fold, anchor_vetoed, and near_floor_rejected with exact denominators", () => {
  const richRecipe = Recipe.parse({
    version: "2026-12-11",
    changelog: [{ version: "2026-12-11", change: "Test 5-stratum draw." }],
    representation: "headline-summary",
    vector_format: "float",
    encoder_preset_file: "config/text-encoder/presets/story-scorer.json",
    policy: {
      floor_min: 0.85,
      guard_member_min: 0.80,
      match_member_median_min: 0.80,
      relax_member_min: 0.70,
      match_title_centroid_min: 0.80,
      guard_title_pair_min: 0.65,
      use_title_vectors: true,
      hubness_weight: 0,
      same_outlet_floor_delta: 0.04,
      min_all_pairs_cosine: 0.70,
      min_all_title_pairs_cosine: 0.58,
    },
    verification: { candidate_floor: 0.75 },
    group_identical_titles: true,
    window_hours: 36,
    inactivity_hours: 36,
    time_weight: 0,
    histogram_bins: 10,
    draw: {
      pair_budget: 20,
      slice_width: 0.01,
      thin_band_half_width: 0.06,
      coarse_slice_width: 0.04,
      bucket_weights: { fully_dissimilar: 2, lower_thin: 2, middle_coarse: 2, upper_thin: 10, fully_similar: 4 },
      thresholds_lookback_days: 14,
    },
  });
  expect(richRecipe.draw_near_floor_min).toBe(0.75);
  expect(() => Recipe.parse({
    ...richRecipe,
    version: "2026-12-21",
    changelog: [{ version: "2026-12-21", change: "Current recipe rejects retired settings." }],
    verification: { candidate_floor: 0.2 },
  })).toThrow();

  const norm = (coords: number[]) => {
    const len = Math.hypot(...coords);
    return coords.map(c => c / len);
  };

  // Axis 0: accepted_merge (01+02 at cos 0.94) + title_relaxed_merge (03 joins {01,02} with cos(02,03)=0.76 < guard_member_min=0.80, centroid >= 0.85, strong titles)
  // Axis 1: same_outlet_fold (04+05 both Outlet Same at cos 0.93 >= 0.89)
  // Axis 2: anchor_vetoed (06 vs 07 at cos 0.88 with conflicting explicit dates "November 10" vs "November 14")
  // Axis 3: near_floor_rejected (08 vs 09 at cos 0.76 in [0.75, 0.85))
  const items: [Placement, number[], number[]][] = [
    [
      { day: date, article: { ...placement("01", "acc-1", "Outlet A").article, title: "Summit accord signed in Geneva", summary: "Ministers signed the Geneva trade accord on Monday." } },
      norm([1, 0, 0, 0, 0]),
      norm([1, 0, 0, 0]),
    ],
    [
      { day: date, article: { ...placement("02", "acc-2", "Outlet B").article, title: "Geneva trade pact finalized", summary: "Envoys finalized the Geneva trade accord on Monday." } },
      norm([0.94, 0.34117444, 0, 0, 0]),
      norm([1, 0, 0, 0]),
    ],
    [
      { day: date, article: { ...placement("03", "rel-3", "Outlet C").article, title: "Envoys endorse Geneva accord", summary: "Delegations endorsed the Geneva trade accord framework." } },
      norm([0.94, -0.34117444, 0, 0, 0]), // cos(01,03)=0.94, cos(02,03)=0.7672 (< 0.80 guard_member_min -> title_relax!)
      norm([1, 0, 0, 0]),
    ],
    [
      { day: date, article: { ...placement("04", "same-4", "Same Desk").article, title: "Harbor crane upgrade starts", summary: "Port engineers started the north berth crane upgrade." } },
      norm([0, 0, 1, 0, 0]),
      norm([0, 1, 0, 0]),
    ],
    [
      { day: date, article: { ...placement("05", "same-5", "Same Desk").article, title: "North berth crane retrofit begins", summary: "Port engineers began retrofitting cranes at the north berth." } },
      norm([0, 0, 0.93, 0.36755952, 0]),
      norm([0, 1, 0, 0]),
    ],
    [
      { day: date, article: { ...placement("06", "veto-6", "Outlet D").article, title: "Apex Corp completes bond sale", summary: "Apex Corp priced USD 500 million notes on November 10 in London." } },
      norm([0, 0, 0, 1, 0]),
      norm([0, 0, 1, 0]),
    ],
    [
      { day: date, article: { ...placement("07", "veto-7", "Outlet E").article, title: "Apex Corp prices senior notes", summary: "Apex Corp priced USD 900 million notes on November 14 in London." } },
      norm([0, 0, 0, 0.88, 0.47497368]),
      norm([0, 0, 1, 0]),
    ],
    [
      { day: date, article: { ...placement("08", "near-8", "Outlet F").article, title: "Regional grid storage trial", summary: "Engineers tested vanadium flow batteries on the coastal grid." } },
      norm([0, 0, 0, 0, 1]),
      norm([0, 0, 0, 1]),
    ],
    [
      { day: date, article: { ...placement("09", "near-9", "Outlet G").article, title: "Coastal battery dispatch study", summary: "Planners reviewed coastal grid battery dispatch margins." } },
      norm([0, 0.649923, 0, 0, 0.76]),
      norm([0, 0, 0, 0.85]),
    ],
  ];

  const articles = items.map(([one]) => one);
  const request = DrawStoryPairsRequest.parse({
    date, cutoff: `${date}T23:59:59Z`, run_id: "2026-12-07-1000", attempt: 1,
    articles, lower_threshold: 0.70, gaps: [],
  });
  const represented: RepresentedWindow = {
    articles,
    fullVectors: new Map(items.map(([one, full]) => [one.article.item_id, full])),
    titleVectors: new Map(items.map(([one, , title]) => [one.article.item_id, title])),
    skips: [],
  };

  const result = drawStoryPairs(request, represented, richRecipe, identity, Infinity);
  const strataMap = new Map(result.decision_strata?.map(s => [s.stratum, s]));
  for (const required of [
    "accepted_merge",
    "title_relaxed_merge",
    "same_outlet_fold",
    "anchor_vetoed",
    "near_floor_rejected",
  ] as const) {
    const summary = strataMap.get(required);
    expect(summary).toBeDefined();
    expect(summary!.eligible_count).toBeGreaterThanOrEqual(1);
    expect(summary!.sampled_count).toBeGreaterThanOrEqual(1);
    expect(summary!.sampling_probability).toBeCloseTo(summary!.sampled_count / summary!.eligible_count, 9);
    expect(result.pairs.some(pair => pair.decision_stratum === required)).toBe(true);
  }
});

test("a drawn pair stores the score the grouping pass compares with floor_min, over the same window", () => {
  const hubRecipe = {
    ...recipe, group_identical_titles: true,
    policy: { ...recipe.policy, hubness_k: 2 }, draw: { ...recipe.draw, pair_budget: 20 },
  };
  const titled = (one: Placement, title: string): Placement => ({ ...one, article: { ...one.article, title } });
  const { request, represented } = windowWith([
    [titled(placement("01", "hub", "A"), "Harbor opens"), [1, 0]],
    [titled(placement("02", "near-a", "B"), "Port reopens"), [0.9, 0.436]],
    [titled(placement("03", "near-b", "C"), "Berth resumes"), [0.9, -0.436]],
    [titled(placement("04", "far", "D"), "Storm warning issued"), [0, 1]],
    [titled(placement("05", "twin", "E"), "Storm warning issued"), [0.1, 0.995]],
  ]);
  const result = drawStoryPairs(request, represented, hubRecipe, identity, Infinity);
  const scoring = scoreStoryWindow(request, represented, hubRecipe);
  const { hubness } = prepareStoryClusterGuards(scoring);
  expect(result.pairs.map(pair => pair.rescaled_score)).toEqual(
    result.pairs.map(pair => scoreStoryClusterPair(pair.left, pair.right, scoring, hubness)!.score));
  // The hubness adjustment moved at least one score, so a copy of the plain similarity would fail here.
  expect(result.pairs.some(pair => pair.rescaled_score !== pair.score)).toBe(true);
  expect(result.pairs.filter(pair => pair.headline).map(pair => pair.rescaled_score)).toEqual([1]);
});

test("refuses an expired draw or an overlapping sampling band through the correct error", () => {
  const { request, represented } = windowWith([]);
  expect(() => drawStoryPairs(request, represented, recipe, identity, performance.now())).toThrow(ClusterDeadlineError);
  expect(() => drawStoryPairs({ ...request, lower_threshold: 0.84 }, represented, recipe, identity, Infinity))
    .toThrow(ClusterInputError);
});
