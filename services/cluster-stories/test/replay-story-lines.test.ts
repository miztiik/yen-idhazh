/** Does a replay fold exactly the pairs each arm's score puts at or above the line, and mark unchecked days? */
import { expect, test } from "bun:test";
import { deriveUrlKey } from "@idhazh/common-contracts";
import { ArticleWindow, Recipe, type Placement } from "../src/declare-cluster-contracts";
import { replayStoryLines } from "../src/replay-story-lines";
import type { RepresentedWindow } from "../src/represent-articles";

const date = "2026-12-10";
// One nearest neighbour, so the rescaled score of a pair is easy to work out by hand.
const recipe = Recipe.parse({
  version: "2026-12-11",
  changelog: [{ version: "2026-12-11", change: "Choose the test scorer." }],
  representation: "headline-summary", vector_format: "float",
  encoder_preset_file: "config/text-encoder/presets/story-scorer.json",
  policy: { floor_min: 0.85, veto_full_ceiling: 0.88, hubness_k: 1, use_title_vectors: false },
  group_identical_titles: true,
  window_hours: 36, inactivity_hours: 36, time_weight: 0, histogram_bins: 4,
  draw: {
    pair_budget: 7, slice_width: 0.05, thin_band_half_width: 0.05, coarse_slice_width: 0.2,
    bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 1, fully_similar: 1 },
    thresholds_lookback_days: 14,
  },
});

const address = (id: string) => `https://news.example/${id}`;
function placement(id: string, title: string, day = date): Placement {
  return { day, article: {
    item_id: `article-${id}`, vertical: "article", source_url: address(id), source_id: `feed-${id}`,
    source_name: `Outlet ${id}`, title, summary: `${title}.`, published_at: `${day}T12:00:00Z`, time_source: "feed",
    band: "medium", truncated: false, rank_score: 1, introduced_by_run: 1, carried_by: 1,
  } };
}
const at = (degrees: number) => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
const nextTo = (degrees: number, cosine: number) => at(degrees + Math.acos(cosine) * 180 / Math.PI);

function replay(entries: [Placement, number[]][], stored: [string, string, number][], lines: number[]) {
  const articles = entries.map(([one]) => one);
  const window = ArticleWindow.parse({ date, cutoff: `${date}T23:59:59Z`, articles });
  const represented: RepresentedWindow = {
    articles, fullVectors: new Map(entries.map(([one, vector]) => [one.article.item_id, vector])),
    titleVectors: new Map(), skips: [],
  };
  const pairs = stored.map(([one, other, cosine], index) => {
    const [left, right] = [deriveUrlKey(address(one)), deriveUrlKey(address(other))].sort();
    return { pair_key: String(index).repeat(64), left_url_key: left!, right_url_key: right!, cosine,
      judged: { sampling_chance: 0.5, verdict: "YES" as const, verdict_swapped: "NO" as const } };
  });
  return replayStoryLines({ window, represented, recipe, judged: { date, pairs },
    settings: { line_values: lines, similarity_tolerance: 0.002, max_differing_share: 0.05 } });
}

test("each arm folds a pair exactly when its own score reaches the line", () => {
  // Each item's nearest neighbour is its partner, so the window mean rescales 0.90 to 0.88375 and 0.835 to 0.85125.
  const { day, differing } = replay([
    [placement("01", "rain floods the valley"), at(0)], [placement("02", "river bursts its banks"), nextTo(0, 0.9)],
    [placement("03", "library gains a new wing"), at(140)], [placement("04", "reading rooms return"), nextTo(140, 0.835)],
  ], [["01", "02", 0.901], ["03", "04", 0.835]], [0.84, 0.86, 0.89]);

  expect(day.folded_items).toEqual({ rules: [2, 1, 0], one_line: [1, 1, 1] });
  expect(day.pairs.map(pair => pair.together)).toEqual([
    { rules: [true, true, false], one_line: [true, true, true] },
    { rules: [true, false, false], one_line: [false, false, false] },
  ]);
  expect(day.pairs[0]!.rescaled_score).toBeCloseTo(0.88375, 12);
  expect(day.pairs[1]!.rescaled_score).toBeCloseTo(0.85125, 12);
  expect([day.trusted, differing]).toEqual([true, 0]);
});

test("identical titles fold under publishing's rules but not under one plain line", () => {
  const { day } = replay([
    [placement("05", "markets close higher"), at(0)], [placement("06", "markets close higher"), nextTo(0, 0.5)],
  ], [["05", "06", 0.51]], [0.85]);

  expect(day.pairs.map(pair => [pair.headline, pair.rescaled_score])).toEqual([[true, 1]]);
  expect(day.folded_items).toEqual({ rules: [1], one_line: [0] });
  expect(day.trusted).toBe(false);
});

test("a copy from the day before shares the story without a fold, and an unscorable pair leaves the day untrusted", () => {
  const { day, unresolved } = replay([
    [placement("07", "new bridge opens downtown"), at(0)],
    [placement("08", "downtown crossing now open", "2026-12-09"), nextTo(0, 0.95)],
  ], [["07", "08", 0.95], ["07", "99", 0.9]], [0.85]);

  expect(day.folded_items).toEqual({ rules: [0], one_line: [0] });
  expect(day.pairs.map(pair => pair.together)).toEqual([{ rules: [true], one_line: [true] }]);
  expect([day.trusted, unresolved]).toEqual([false, ["1".repeat(64)]]);
});
