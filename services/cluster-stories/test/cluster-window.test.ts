import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { admitFreshReportKeys } from "../src/check-story-admission";
import { ClusterDeadlineError } from "../src/cluster-errors";
import { hoursToMicros, instantMicros } from "../src/cluster-utc";
import { clusterWindow, clusterWindowWithDiagnostics } from "../src/cluster-window";
import { ArticleWindow, AssembleStoryItem, Recipe, Settings } from "../src/declare-cluster-contracts";
import type { Article, Placement } from "../src/declare-cluster-contracts";
import { identifyClusterRecipe } from "../src/load-cluster-settings";
import { articleSkip, type RepresentedWindow } from "../src/represent-articles";
import { scoreStoryPair, scoreStoryWindow } from "../src/score-story-window";

const recipe = Recipe.parse(JSON.parse(readFileSync(
  new URL("../../../config/cluster-stories/presets/initial.json", import.meta.url), "utf8",
)));
const day = "2026-12-08";
const published = `${day}T01:00:00Z`;
const fp32 = (...coordinates: number[]) => Array.from(Float32Array.from(coordinates));

function story(id: string, fields: Partial<Article> = {}, placed = day): Placement {
  return {
    day: placed,
    article: {
      item_id: id, vertical: id.split("-")[0]!, source_url: `https://example.test/${id}`,
      source_id: id, source_name: id, title: "Central bank raises rates",
      summary: "The committee approved the increase.", published_at: published,
      time_source: "feed", band: "high", truncated: false, rank_score: 1,
      introduced_by_run: 1, carried_by: 1, ...fields,
    },
  };
}

function encoded(articles: Placement[], full: number[][], title: number[][] = []) {
  const request = ArticleWindow.parse({ date: day, cutoff: `${day}T02:00:00Z`, articles });
  const represented: RepresentedWindow = {
    articles: request.articles, skips: [],
    fullVectors: new Map(full.map((vector, index) => [articles[index]!.article.item_id, vector])),
    titleVectors: new Map(title.map((vector, index) => [articles[index]!.article.item_id, vector])),
  };
  return { request, represented };
}

test("compensates small squared FP32 coordinates before applying the merge floor", () => {
  const { request, represented } = encoded([
    story("world-01", { title: "A bank raises rates" }),
    story("world-02", { title: "Policy committee records a vote" }),
  ], [fp32(1, ...Array(12).fill(0)), fp32(1, ...Array(12).fill(2 ** -27))]);
  const score = 0.9999999999999998; // CPython 3.12 sum of the squared encoder coordinates.
  const strict = { ...recipe, policy: { ...recipe.policy, floor_min: 1, veto_full_ceiling: 1 } };
  const terms = scoreStoryPair("world-01", "world-02", scoreStoryWindow(request, represented, strict));
  expect(terms).toEqual({ cosine: score, score, headline: false });
  expect(clusterWindow(request, represented, strict, Infinity).map(group => group.member_item_ids))
    .toEqual([["world-01"], ["world-02"]]);
  const inclusive = { ...strict, policy: { ...strict.policy, floor_min: score } };
  expect(clusterWindow(request, represented, inclusive, Infinity).map(group => group.member_item_ids))
    .toEqual([["world-01", "world-02"]]);
});

test("does not join repeated canonical URLs, even through a matching headline", () => {
  const canonical = "https://example.test/central-bank";
  const { request, represented } = encoded([
    story("world-03", { source_url: "https://EXAMPLE.test:443/central-bank" }),
    story("markets-01", { source_url: canonical }),
    story("world-02", { source_url: canonical, rank_score: 2 }),
  ], [[1, 0], [1, 0], [1, 0]]);
  const scoring = scoreStoryWindow(request, represented, recipe);
  expect(scoreStoryPair("world-02", "markets-01", scoring)).toBeNull();
  expect(scoreStoryPair("world-02", "world-03", scoring)).toEqual({ cosine: 1, score: 1, headline: true });
  expect(clusterWindow(request, represented, recipe, Infinity).map(group => group.member_item_ids))
    .toEqual([["world-02", "world-03"], ["markets-01"]]);
});

test("reduces pinned Unicode headlines and compares figures at their stated precision", () => {
  const { request, represented } = encoded([
    story("world-01", { title: "Stra\u00dfe \u{1c89} gains \u0662.5m" }),
    story("world-02", { title: "STRASSE gains 2 million" }),
    story("world-03", { title: "Strasse gains 3 million" }),
    story("world-04", { title: "Strasse gains" }),
    story("world-05", { title: "\u{1e030} gains" }),
    story("world-06", { title: "\u0430 gains" }),
    story("world-07", { title: "Spelling \u{11f04}2" }),
    story("world-08", { title: "Spelling \u{11f04}3" }),
  ], [[1, 0], [0, 1], [1, 0], [0, 1], [0, 1], [1, 0], [1, 0], [0, 1]]);
  const scoring = scoreStoryWindow(request, represented, recipe);
  expect(scoreStoryPair("world-01", "world-02", scoring)).toEqual({ cosine: 0, score: 1, headline: true });
  expect(scoreStoryPair("world-01", "world-03", scoring)).toBeNull();
  expect(scoreStoryPair("world-01", "world-04", scoring)).toEqual({ cosine: 0, score: 0, headline: false });
  expect(scoreStoryPair("world-05", "world-06", scoring)).toEqual({ cosine: 0, score: 1, headline: true });
  expect(scoreStoryPair("world-07", "world-08", scoring)).toEqual({ cosine: 0, score: 0, headline: false });
});

test("rechecks the weakest title pair and reports Python's centroid after a valid relaxation", () => {
  const { request, represented } = encoded([
    story("world-01", { title: "A tariff starts" }),
    story("world-02", { title: "The cabinet votes" }),
    story("world-03", { title: "Imports cost more" }),
  ], [fp32(1, 0), fp32(0.9335804265, 0.3583679495), fp32(0.7986355100, 0.6018150232)],
  [fp32(1, 0), fp32(0.984807753, 0.173648178), fp32(0.64278761, 0.766044443)]);
  expect(clusterWindow(request, represented, recipe, Infinity).map(group => group.member_item_ids))
    .toEqual([["world-01"], ["world-02", "world-03"]]);
  const agreeingTitles = { ...represented, titleVectors: new Map([
    ["world-01", [1, 0]], ["world-02", [1, 0]], ["world-03", [1, 0]],
  ]) };
  const groups = clusterWindow(request, agreeingTitles, recipe, Infinity);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({
    member_item_ids: ["world-01", "world-02", "world-03"],
    // CPython 3.12 with these exact FP32 vectors, not rounded unit-vector coordinates.
    centroid_mean_cosine: 0.9653413445823164,
    centroid_min_cosine: 0.9434368916634338,
  });
});

test("keeps earlier placement order separate from lead ordering and today-only signals", () => {
  const { request, represented } = encoded([
    story("world-09", { published_at: "2026-12-07T15:00:00Z", source_name: "Earlier Desk", rank_score: 3 }, "2026-12-07"),
    story("world-02", { source_name: "North", rank_score: 8, truncated: true, summary: "\x1c\u039f\u03a3\u0085today\r\n\r\nON air" }),
    story("world-08", { published_at: "2026-12-06T13:00:00Z", source_name: "Earlier Desk", rank_score: 4 }, "2026-12-06"),
    story("world-04", { source_name: "East", rank_score: 20, band: "low", summary: "\u03bf\u03c2 TODAY on air" }),
    story("world-07", { published_at: "2026-12-07T16:00:00Z", source_name: "Another Desk", rank_score: 5 }, "2026-12-07"),
    story("world-01", { source_name: "South", rank_score: 0, band: "medium", summary: "\u03bf\u03c2 today on air" }),
    story("world-03", { source_name: "South", rank_score: null, time_source: "first_seen", summary: "\u03bf\u03c3 today on air" }),
    story("world-10", { published_at: "2026-12-06T12:59:59Z" }, "2026-12-06"),
  ], [[0, 1], [1, 0], [0, 1], [1, 0], [0, 1], [1, 0], [1, 0], [0, 1]]);
  const scoring = scoreStoryWindow(request, represented, recipe);
  const ids = (entries: Placement[]) => entries.map(({ article }) => article.item_id);
  expect(ids(scoring.today)).toEqual(["world-02", "world-04", "world-01", "world-03"]);
  expect(ids(scoring.earlier)).toEqual(["world-08", "world-10", "world-09", "world-07"]);
  expect(scoring.byId.get("world-02")?.article.summary).toBe("\u039f\u03a3 today\n\nON air");
  expect(scoreStoryPair("world-01", "world-08", scoring)?.score).toBe(1);
  expect(scoreStoryPair("world-01", "world-10", scoring)).toBeNull();
  expect(clusterWindow(request, represented, recipe, Infinity)).toEqual([{
    anchor_item_id: "world-01",
    member_item_ids: ["world-01", "world-04", "world-02", "world-03"],
    full_member_item_ids: ["world-01", "world-04", "world-02", "world-03", "world-07", "world-08", "world-09"],
    faithful_outlets_today: 2, total_outlets_today: 3, earlier_outlets_36h: 2,
    centroid_mean_cosine: 1, centroid_min_cosine: 1, unique_summary_count: 2, median_summary_words: 4,
  }]);
  expect(() => clusterWindow(request, represented, recipe, performance.now())).toThrow(ClusterDeadlineError);
});

test("enforces complete-link diameter bounds across multi-member bridges and deduplicates veto witnesses", () => {
  // Bridge B agrees with both A (cos = 0.94) and C (cos = 0.94) so centroid(AB, C) = 0.8667 >= 0.85,
  // while endpoints A and C sit at raw cos = 0.7672 < 0.78 (min_all_pairs_cosine).
  const bridge = [1, 0, 0];
  const endpointA = [0.94, 0.34117444, 0];
  const endpointC = [0.94, -0.34117444, 0];
  const { request, represented } = encoded([
    story("world-01", { source_name: "Desk A", title: "Port treaty talks open" }),
    story("world-02", { source_name: "Desk B", title: "Ministers review maritime accord" }),
    story("world-03", { source_name: "Desk C", title: "Customs schedule updated" }),
  ], [endpointA, bridge, endpointC], [[1, 0], [1, 0], [1, 0]]);

  const { clusters, diagnostics } = clusterWindowWithDiagnostics(request, represented, recipe, Infinity);
  expect(clusters.map(group => group.member_item_ids)).toEqual([["world-01", "world-02"], ["world-03"]]);
  expect(diagnostics.merges_vetoed_by_guard.diameter).toBe(1);

  // Lowering min_all_pairs_cosine while keeping title cosine(A, C) = 0.5 < min_all_title_pairs_cosine (0.58) still blocks.
  const relaxedPairFloor = { ...recipe, policy: { ...recipe.policy, min_all_pairs_cosine: 0.7, guard_member_min: 0.7 } };
  const clashingTitles = {
    ...represented,
    titleVectors: new Map([
      ["world-01", [1, 0]],
      ["world-02", [0.88, 0.47497368]],
      ["world-03", [0.5, 0.8660254]],
    ]),
  };
  const titleBlocked = clusterWindowWithDiagnostics(request, clashingTitles, relaxedPairFloor, Infinity);
  expect(titleBlocked.clusters.map(group => group.member_item_ids)).toEqual([["world-01", "world-02"], ["world-03"]]);
  expect(titleBlocked.diagnostics.merges_vetoed_by_guard.diameter).toBe(1);
});

test("aligns same-day undated admission across representArticles, admitFreshReportKeys, cross-day vetoes, and recipe hash", () => {
  const settings = Settings.parse(JSON.parse(readFileSync(
    new URL("../../../config/cluster-stories/presets/../../cluster-stories/settings.json", import.meta.url), "utf8",
  )));
  const cutoff = instantMicros(`${day}T12:00:00Z`);
  const since = cutoff - hoursToMicros(recipe.window_hours);
  const undatedToday = story("world-01", { published_at: null, time_source: "unknown", source_name: "Wire A" });
  const datedToday = story("world-02", { source_name: "Wire B", rank_score: 5 });
  const undatedYesterday = story("world-03", { published_at: null, time_source: "unknown", source_name: "Wire C" }, "2026-12-07");

  expect(articleSkip(undatedToday.article, cutoff, since, settings.max_article_chars, true)).toBeUndefined();
  expect(articleSkip(undatedYesterday.article, cutoff, since, settings.max_article_chars, false))
    .toEqual({ item_id: "world-03", role: "full", code: "MISSING_TIME" });

  const assembleItem = AssembleStoryItem.parse({
    ...undatedToday.article,
    section_id: "world",
  });
  const freshEnabled = admitFreshReportKeys({
    maySettle: true,
    items: [assembleItem],
    freshItemIds: new Set(["world-01"]),
    priorKeys: new Set(),
    activeClusters: [],
    cutoff: `${day}T12:00:00Z`,
    recipe,
    settings,
  });
  expect(freshEnabled).toHaveLength(1);
  const freshDisabled = admitFreshReportKeys({
    maySettle: true,
    items: [assembleItem],
    freshItemIds: new Set(["world-01"]),
    priorKeys: new Set(),
    activeClusters: [],
    cutoff: `${day}T12:00:00Z`,
    recipe: { ...recipe, allow_undated_same_day: false },
    settings,
  });
  expect(freshDisabled).toEqual([]);

  // Even if an undated item appears alongside an earlier dated placement, cross-day scoring vetoes the pair.
  const earlierDated = story("world-04", { published_at: "2026-12-07T18:00:00Z", source_name: "Wire D" }, "2026-12-07");
  const { request, represented } = encoded([undatedToday, datedToday, earlierDated], [[1, 0], [1, 0], [1, 0]]);
  const scoring = scoreStoryWindow(request, represented, recipe);
  expect(scoreStoryPair("world-01", "world-04", scoring)).toBeNull();
  const clusters = clusterWindow(request, represented, recipe, Infinity);
  expect(clusters[0]?.anchor_item_id).toBe("world-02");
  expect(clusters[0]?.member_item_ids).toEqual(["world-02", "world-01"]);

  // Recipe SHA-256 changes whenever any new guard or undated-admission knob moves.
  const baseSha = identifyClusterRecipe(recipe);
  expect(identifyClusterRecipe({ ...recipe, allow_undated_same_day: false })).not.toBe(baseSha);
  expect(identifyClusterRecipe({ ...recipe, policy: { ...recipe.policy, hubness_weight: 0.25 } })).not.toBe(baseSha);
  expect(identifyClusterRecipe({ ...recipe, policy: { ...recipe.policy, same_outlet_floor_delta: 0.02 } })).not.toBe(baseSha);
});
