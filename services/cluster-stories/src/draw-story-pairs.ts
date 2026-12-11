/** Return the selected cross-outlet pairs and evidence for one represented window. */
import { createHash } from "node:crypto";
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import { DrawSamplingSchema, MAX_SCORE_BINS, SAMPLING_VERSION } from "@idhazh/common-contracts/story-draw/contract";
import { allocateStoryDraw, bisectRight, cutStoryDrawGrid, DrawGeometryError } from "@idhazh/common-contracts/story-draw/grid";
import { ClusterDeadlineError, ClusterInputError } from "./cluster-errors";
import type { DrawStoryPairsRequest, DrawStoryPairsResult, Recipe, RecipeIdentity } from "./declare-cluster-contracts";
import { CLUSTER_VERSION } from "./declare-cluster-paths";
import type { RepresentedWindow } from "./represent-articles";
import { scoreStoryPair, scoreStoryWindow, type StoryScoring } from "./score-story-window";

type ScoredPair = Pick<DrawStoryPairsResult["pairs"][number], "left" | "right" | "cosine" | "headline" | "score">;
const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

function collectCanonicalPairs(scoring: StoryScoring, checkDeadline: () => void) {
  const placement = ({ article }: StoryScoring["today"][number], own: boolean) => ({
    id: article.item_id, key: scoring.urlKeyById.get(article.item_id)!, outlet: article.source_name, own,
  });
  const ordered = [
    ...scoring.today.map(one => placement(one, true)),
    ...scoring.earlier.map(one => placement(one, false)),
  ].sort((a, b) => compareText(a.id, b.id));
  const kept = new Map<string, { ownCount: number; pair: ScoredPair }>();
  for (const [i, a] of ordered.entries()) {
    for (let j = i + 1; j < ordered.length; j++) {
      checkDeadline();
      const b = ordered[j]!;
      if ((!a.own && !b.own) || a.outlet === b.outlet) continue;
      // A sorted concatenation of two fixed-width address keys is already unambiguous.
      const key = a.key < b.key ? a.key + b.key : b.key + a.key;
      const ownCount = Number(a.own) + Number(b.own);
      const previous = kept.get(key);
      if (previous !== undefined && previous.ownCount >= ownCount) continue;
      // Keep unadjusted cosine*cosine_weight scores and anchor-vetoed cross-outlet pairs in the draw pool
      // so Council's pair-verdicts contract (similarity_score == cosine * cosine_weight) holds across slices.
      const terms = scoreStoryPair(a.id, b.id, scoring);
      if (terms === null) continue;
      const { cosine, headline, score } = terms;
      kept.set(key, { ownCount, pair: { left: a.id, right: b.id, cosine, headline, score } });
    }
  }
  return kept.values();
}

export function drawStoryPairs(
  request: DrawStoryPairsRequest,
  represented: RepresentedWindow,
  recipe: Recipe,
  identity: RecipeIdentity,
  deadline: number,
): DrawStoryPairsResult {
  const checkDeadline = () => {
    if (performance.now() >= deadline) throw new ClusterDeadlineError("Story draw exceeded its configured deadline");
  };
  checkDeadline();
  let grid: ReturnType<typeof cutStoryDrawGrid>;
  try {
    grid = cutStoryDrawGrid(request.lower_threshold, recipe.policy.floor_min, recipe.draw);
  } catch (error) {
    if (error instanceof DrawGeometryError) throw new ClusterInputError(error.message);
    throw error;
  }
  const sampling = DrawSamplingSchema.safeParse({
    version: SAMPLING_VERSION,
    date: request.date,
    run_id: request.run_id,
    attempt: request.attempt,
    merge_floor: recipe.policy.floor_min,
    lower_threshold: Math.max(request.lower_threshold, grid.lowerAnchor),
    lower_anchor: grid.lowerAnchor,
    half_width: recipe.draw.thin_band_half_width,
    pair_budget: recipe.draw.pair_budget,
    slices: grid.slices,
  });
  if (!sampling.success) throw new ClusterInputError("Story draw has invalid sampling evidence");

  const bins = recipe.histogram_bins;
  if (bins > MAX_SCORE_BINS) throw new ClusterInputError("Story draw histogram exceeds the score bin limit");
  const edges = Array.from({ length: bins + 1 }, (_, i) => (2 * i - bins) / bins);
  const interiors = edges.slice(1, -1), counts = new Array<number>(bins).fill(0);
  const lows = grid.slices.map(one => one.low), held = grid.slices.map((): ScoredPair[] => []);
  const scoring = scoreStoryWindow(request, represented, recipe);
  for (const { pair } of collectCanonicalPairs(scoring, checkDeadline)) {
    checkDeadline();
    const bin = bisectRight(interiors, Math.max(-1, Math.min(1, pair.score)));
    counts[bin] = counts[bin]! + 1;
    held[Math.max(0, bisectRight(lows, pair.score) - 1)]!.push(pair);
  }
  const { takes, outcomes } = allocateStoryDraw(grid, held.map(pool => pool.length), recipe.draw,
    request.gaps.map(({ interval, reference }) => [interval, reference]));

  // Keep the original sorted, indented Python scorer stamp, including its trailing newline.
  const prefix = `${request.date}{\n  "cosine_weight": ${pythonFloat(recipe.policy.cosine_weight)},\n`
    + `  "scorer_model": ${JSON.stringify(identity.encoder.model_id)}\n}\n`;
  const chosen: { pair: DrawStoryPairsResult["pairs"][number]; order: string }[] = [];
  for (const [i, count] of takes.entries()) {
    if (!count) continue;
    const slice = grid.slices[i]!, pool = held[i]!;
    const ordered = pool.map(pair => {
      checkDeadline();
      return { pair, order: createHash("sha256").update(prefix + pair.left + pair.right, "utf8").digest("hex") };
    }).sort((a, b) => compareText(a.order, b.order));
    for (let rank = 0; rank < count; rank++) {
      const { pair, order } = ordered[rank]!;
      chosen.push({ pair: {
        ...pair, bucket: slice.bucket, slice_low: slice.low, slice_high: slice.high,
        slice_pairs_available: pool.length, slice_pairs_judged: count, slice_rank: rank, deal_index: chosen.length,
      }, order });
    }
  }
  const pairs = chosen.sort((a, b) =>
    a.pair.slice_rank / a.pair.slice_pairs_judged - b.pair.slice_rank / b.pair.slice_pairs_judged
    || compareText(a.order, b.order)).map(one => one.pair);
  checkDeadline();
  return {
    version: CLUSTER_VERSION, recipe: identity, pairs, sampling: sampling.data,
    histogram: { stamp: identity.recipe_sha256, edges, counts },
    feedback_outcomes: outcomes, skips: [...represented.skips],
  };
}
