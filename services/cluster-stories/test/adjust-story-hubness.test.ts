/** Unit tests for clone-deduplicated CSLS local-neighborhood scaling. */
import { expect, test } from "bun:test";
import { buildStoryHubnessTable, type StoryHubnessItem } from "../src/adjust-story-hubness";
import { clusterWindow } from "../src/cluster-window";
import { ArticleWindow, Recipe } from "../src/declare-cluster-contracts";
import type { Article, Placement } from "../src/declare-cluster-contracts";
import type { RepresentedWindow } from "../src/represent-articles";
import { storyNorm, unitStoryVector } from "../src/score-story-vectors";

const DAY = "2026-12-10";
const CUTOFF = `${DAY}T12:00:00Z`;

function makeUnit(dim: number, entries: readonly [number, number][]): Float64Array {
  const raw = new Float64Array(dim);
  for (const [axis, value] of entries) raw[axis] = value;
  return unitStoryVector(raw, storyNorm(raw));
}

test("leaves small windows and zero-weight policies unadjusted", () => {
  const items: StoryHubnessItem[] = [
    { id: "world-01", urlKey: "u1", unit: makeUnit(4, [[0, 1]]) },
    { id: "world-02", urlKey: "u2", unit: makeUnit(4, [[0, 0.88], [1, 0.475]]) },
    { id: "world-03", urlKey: "u3", unit: makeUnit(4, [[2, 1]]) },
  ];

  const smallWindow = buildStoryHubnessTable(items, {
    hubnessK: 2,
    hubnessWeight: 0.5,
    cloneCeiling: 0.91,
  });
  expect(smallWindow.applied).toBe(false);
  expect(smallWindow.scoreCsls("world-01", "world-02", 0.88)).toBe(0.88);

  const fourItems = [...items, { id: "world-04", urlKey: "u4", unit: makeUnit(4, [[3, 1]]) }];
  const disabled = buildStoryHubnessTable(fourItems, {
    hubnessK: 2,
    hubnessWeight: 0,
    cloneCeiling: 0.91,
  });
  expect(disabled.applied).toBe(false);
  expect(disabled.scoreCsls("world-01", "world-02", 0.88)).toBe(0.88);
});

test("penalizes generic cross-topic hubs while boosting isolated mutual pairs invariantly to order", () => {
  const dim = 16;
  // Hub H shares axis 0 with 10 mutually orthogonal spoke items at cosine ~0.88.
  const hubUnit = makeUnit(dim, [[0, 1]]);
  const items: StoryHubnessItem[] = [{ id: "tech-hub", urlKey: "url-hub", unit: hubUnit }];
  for (let i = 1; i <= 10; i++) {
    items.push({
      id: `tech-spoke-${String(i).padStart(2, "0")}`,
      urlKey: `url-spoke-${i}`,
      unit: makeUnit(dim, [[0, 0.88], [i, Math.sqrt(1 - 0.88 * 0.88)]]),
    });
  }
  // Isolated mutual pair (A, B) on axes 12..13 has cosine 0.88 with each other and 0 with the hub/spokes.
  const pairA = makeUnit(dim, [[12, 1]]);
  const pairB = makeUnit(dim, [[12, 0.88], [13, Math.sqrt(1 - 0.88 * 0.88)]]);
  items.push(
    { id: "science-01", urlKey: "url-sci-1", unit: pairA },
    { id: "science-02", urlKey: "url-sci-2", unit: pairB },
  );

  const forward = buildStoryHubnessTable(items, {
    hubnessK: 10,
    hubnessWeight: 0.5,
    cloneCeiling: 0.91,
  });
  const reversed = buildStoryHubnessTable([...items].reverse(), {
    hubnessK: 10,
    hubnessWeight: 0.5,
    cloneCeiling: 0.91,
  });

  expect(forward.applied).toBe(true);
  const hubSpokeScore = forward.scoreCsls("tech-hub", "tech-spoke-01", 0.88);
  const mutualPairScore = forward.scoreCsls("science-01", "science-02", 0.88);

  // Hub-spoke score drops well below the 0.85 merge floor; isolated mutual pair rises above 0.88.
  expect(hubSpokeScore).toBeLessThan(0.82);
  expect(mutualPairScore).toBeGreaterThan(0.88);
  expect(hubSpokeScore).toBeCloseTo(reversed.scoreCsls("tech-hub", "tech-spoke-01", 0.88), 12);
  expect(mutualPairScore).toBeCloseTo(reversed.scoreCsls("science-01", "science-02", 0.88), 12);
  expect(forward.scoreCsls("science-01", "science-02", 0.999)).toBeLessThanOrEqual(1);
});

test("keeps a 12-outlet breaking wire event intact while splitting a 10-spoke beat hub", () => {
  const dim = 32;
  const placements: Placement[] = [];
  const fullVectors = new Map<string, number[]>();

  function addArticle(id: string, outlet: string, title: string, summary: string, unit: Float64Array): void {
    placements.push({
      day: DAY,
      article: {
        item_id: id,
        vertical: "world",
        source_url: `https://${id}.example/story`,
        source_id: id,
        source_name: outlet,
        title,
        summary,
        published_at: `${DAY}T06:00:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 50,
        introduced_by_run: 1,
        carried_by: 1,
      } satisfies Article,
    });
    fullVectors.set(id, Array.from(unit));
  }

  // 12 distinct outlets covering the same Geneva treaty signing at pairwise cosine ~0.94.
  for (let i = 1; i <= 12; i++) {
    const id = `world-${String(i).padStart(2, "0")}`;
    const jitterAxis = 2 + (i % 10);
    const unit = makeUnit(dim, [[1, 0.97], [jitterAxis, 0.18], [12 + (i % 6), 0.08]]);
    addArticle(
      id,
      `Outlet ${i}`,
      `Ministers Sign Caspian Maritime Treaty in Geneva`,
      `Delegations in Geneva signed the Caspian Maritime Treaty on Wednesday to establish joint search corridors.`,
      unit,
    );
  }

  // 1 generic beat hub + 10 distinct spoke stories sharing axis 0 at cosine ~0.87 (< 0.91).
  addArticle(
    "world-50",
    "Global Beat",
    "Weekly Infrastructure Briefs Across Regional Ports",
    "Regional port authorities reviewed dredging schedules and customs automation upgrades.",
    makeUnit(dim, [[0, 1]]),
  );
  for (let i = 1; i <= 10; i++) {
    const id = `world-${String(50 + i).padStart(2, "0")}`;
    addArticle(
      id,
      `Spoke Desk ${i}`,
      `Terminal Upgrade ${i} Advances`,
      `Local engineers completed routine berth inspection phase ${i}.`,
      makeUnit(dim, [[0, 0.87], [18 + i, Math.sqrt(1 - 0.87 * 0.87)]]),
    );
  }

  const recipe = Recipe.parse({
    version: "2026-12-11",
    changelog: [{ version: "2026-12-11", change: "Test hubness scaling on multi-outlet breaking news." }],
    representation: "headline-summary",
    vector_format: "float",
    encoder_preset_file: "config/text-encoder/presets/story-scorer.json",
    policy: {
      floor_min: 0.85,
      guard_member_min: 0.80,
      match_member_median_min: 0.80,
      relax_member_min: 0.70,
      veto_full_ceiling: 0.88,
      use_title_vectors: false,
      hubness_k: 10,
      hubness_weight: 0.5,
    },
    group_identical_titles: false,
    allow_undated_same_day: true,
    window_hours: 36,
    inactivity_hours: 36,
    time_weight: 0,
    histogram_bins: 10,
    draw: {
      pair_budget: 10,
      slice_width: 0.05,
      thin_band_half_width: 0.05,
      coarse_slice_width: 0.2,
      bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 1, fully_similar: 1 },
      thresholds_lookback_days: 14,
    },
  });

  const request = ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles: placements });
  const represented: RepresentedWindow = {
    articles: placements,
    fullVectors,
    titleVectors: new Map(),
    skips: [],
  };

  const clusters = clusterWindow(request, represented, recipe, Infinity);
  const treatyCluster = clusters.find(cluster => cluster.member_item_ids.includes("world-01"));
  expect(treatyCluster?.member_item_ids).toHaveLength(12);

  const hubCluster = clusters.find(cluster => cluster.member_item_ids.includes("world-50"));
  expect(hubCluster?.member_item_ids).toEqual(["world-50"]);
});
