/** Return the selected cross-outlet and same-outlet-fold pairs and stratum evidence for one represented window. */
import { createHash } from "node:crypto";
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import {
  DrawSamplingSchema,
  JUDGE_DECISION_STRATA,
  MAX_SCORE_BINS,
  PRIORITY_DRAW_STRATA,
  SAMPLING_VERSION,
  validateDecisionStrataCells,
  type DrawSliceStratum,
  type DrawStratumSummary,
  type JudgeDecisionStratum,
} from "@idhazh/common-contracts/story-draw/contract";
import { allocateStoryDraw, bisectRight, cutStoryDrawGrid, DrawGeometryError } from "@idhazh/common-contracts/story-draw/grid";
import { ClusterDeadlineError, ClusterInputError } from "./cluster-errors";
import { clusterStoryMembersWithTriggers } from "./cluster-story-members";
import { compareEventAnchors } from "./compare-event-anchors";
import type {
  DrawStoryPairsRequest,
  DrawStoryPairsResult,
  MergeTrigger,
  Recipe,
  RecipeIdentity,
} from "./declare-cluster-contracts";
import { CLUSTER_VERSION } from "./declare-cluster-paths";
import type { RepresentedWindow } from "./represent-articles";
import {
  prepareStoryClusterGuards,
  scoreStoryClusterPair,
  scoreStoryPair,
  scoreStoryWindow,
  type StoryScoring,
} from "./score-story-window";
import { publishedCasefold } from "./story-unicode";

type BaseScoredPair = {
  left: string;
  right: string;
  cosine: number;
  headline: boolean;
  score: number;
  rescaledScore: number | null;
  sameOutlet: boolean;
  stratum: JudgeDecisionStratum;
};

const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const unorderedItemKey = (left: string, right: string) => left < right ? `${left}\0${right}` : `${right}\0${left}`;
const PRIORITY_SET: ReadonlySet<JudgeDecisionStratum> = new Set(PRIORITY_DRAW_STRATA);

function collectCanonicalPairs(
  scoring: StoryScoring,
  represented: RepresentedWindow,
  deadline: number,
  checkDeadline: () => void,
): Iterable<{ ownCount: number; pair: BaseScoredPair }> {
  const { groups, mergeTrace, anchorVetoPairs } = clusterStoryMembersWithTriggers(
    scoring,
    represented.titleVectors,
    deadline,
  );
  const guards = prepareStoryClusterGuards(scoring);
  const clusterById = new Map<string, number>();
  groups.forEach((members, idx) => {
    for (const id of members) clusterById.set(id, idx);
  });
  const joinTriggerByPair = new Map<string, MergeTrigger>();
  for (const step of mergeTrace) {
    for (const leftId of step.leftMembers) {
      for (const rightId of step.rightMembers) {
        const key = unorderedItemKey(leftId, rightId);
        if (!joinTriggerByPair.has(key)) joinTriggerByPair.set(key, step.trigger);
      }
    }
  }

  const nearFloorMin = Math.min(
    scoring.recipe.draw_near_floor_min,
    scoring.recipe.policy.floor_min - scoring.recipe.draw.thin_band_half_width,
  );

  const placement = ({ article }: StoryScoring["today"][number], own: boolean) => ({
    id: article.item_id,
    key: scoring.urlKeyById.get(article.item_id)!,
    outlet: publishedCasefold(article.source_name).trim(),
    own,
  });
  const ordered = [
    ...scoring.today.map(one => placement(one, true)),
    ...scoring.earlier.map(one => placement(one, false)),
  ].sort((a, b) => compareText(a.id, b.id));

  const kept = new Map<string, { ownCount: number; pair: BaseScoredPair }>();
  for (const [i, a] of ordered.entries()) {
    for (let j = i + 1; j < ordered.length; j++) {
      checkDeadline();
      const b = ordered[j]!;
      if (!a.own && !b.own) continue;
      const sameOutlet = a.outlet === b.outlet;
      const clusterA = clusterById.get(a.id);
      const merged = clusterA !== undefined && clusterA === clusterById.get(b.id);
      // Include cross-outlet pairs plus same-outlet pairs that were folded into one cluster.
      if (sameOutlet && !merged) continue;

      const key = a.key < b.key ? a.key + b.key : b.key + a.key;
      const ownCount = Number(a.own) + Number(b.own);
      const previous = kept.get(key);
      if (previous !== undefined && previous.ownCount >= ownCount) continue;

      // Preserve unadjusted cosine*cosine_weight scores so pair-verdicts invariants hold across slices.
      const terms = scoreStoryPair(a.id, b.id, scoring);
      if (terms === null) continue;
      const cslsTerms = scoreStoryClusterPair(a.id, b.id, scoring, guards.hubness);
      const itemKey = unorderedItemKey(a.id, b.id);
      const joinTrigger = joinTriggerByPair.get(itemKey);

      let stratum: JudgeDecisionStratum;
      if (merged) {
        if (sameOutlet) {
          stratum = "same_outlet_fold";
        } else if (terms.headline || joinTrigger === "headline") {
          stratum = "headline_override";
        } else if (
          joinTrigger === "title_relax"
          || (cslsTerms !== null && cslsTerms.score < scoring.recipe.policy.guard_member_min)
        ) {
          stratum = "title_relaxed_merge";
        } else {
          stratum = "accepted_merge";
        }
      } else {
        const effectiveScore = Math.max(terms.score, cslsTerms?.score ?? terms.score);
        const conservative = Math.min(terms.cosine, cslsTerms?.score ?? terms.score);
        const leftAnchors = guards.anchorsById.get(a.id);
        const rightAnchors = guards.anchorsById.get(b.id);
        const anchorVeto = anchorVetoPairs.has(itemKey) || (
          effectiveScore >= nearFloorMin
          && leftAnchors !== undefined
          && rightAnchors !== undefined
          && compareEventAnchors(leftAnchors, rightAnchors, conservative, scoring.recipe.policy).status === "veto"
        );
        if (anchorVeto) {
          stratum = "anchor_vetoed";
        } else if (effectiveScore >= nearFloorMin) {
          stratum = "near_floor_rejected";
        } else {
          stratum = "random_noncandidate";
        }
      }

      const { cosine, headline, score } = terms;
      kept.set(key, {
        ownCount,
        pair: {
          left: a.id, right: b.id, cosine, headline, score, rescaledScore: cslsTerms?.score ?? null,
          sameOutlet, stratum,
        },
      });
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

  const bins = recipe.histogram_bins;
  if (bins > MAX_SCORE_BINS) throw new ClusterInputError("Story draw histogram exceeds the score bin limit");
  const edges = Array.from({ length: bins + 1 }, (_, i) => (2 * i - bins) / bins);
  const interiors = edges.slice(1, -1), counts = new Array<number>(bins).fill(0);
  const lows = grid.slices.map(one => one.low), held = grid.slices.map((): BaseScoredPair[] => []);
  const scoring = scoreStoryWindow(request, represented, recipe);
  for (const { pair } of collectCanonicalPairs(scoring, represented, deadline, checkDeadline)) {
    checkDeadline();
    if (!pair.sameOutlet) {
      const bin = bisectRight(interiors, Math.max(-1, Math.min(1, pair.score)));
      counts[bin] = counts[bin]! + 1;
    }
    held[Math.max(0, bisectRight(lows, pair.score) - 1)]!.push(pair);
  }
  const { takes, outcomes } = allocateStoryDraw(
    grid,
    held.map(pool => pool.length),
    recipe.draw,
    request.gaps.map(({ interval, reference }) => [interval, reference]),
  );

  // Keep the original sorted, indented Python scorer stamp, including its trailing newline.
  const prefix = `${request.date}{\n  "cosine_weight": ${pythonFloat(recipe.policy.cosine_weight)},\n`
    + `  "scorer_model": ${JSON.stringify(identity.encoder.model_id)}\n}\n`;

  type OrderedCandidate = { pair: BaseScoredPair; order: string; sliceIndex: number };
  const orderedSlices: OrderedCandidate[][] = held.map((pool, sliceIndex) =>
    pool.map(pair => {
      checkDeadline();
      return {
        pair,
        sliceIndex,
        order: createHash("sha256").update(prefix + pair.left + pair.right, "utf8").digest("hex"),
      };
    }).sort((a, b) => compareText(a.order, b.order)),
  );

  const selectedBySlice: OrderedCandidate[][] = orderedSlices.map((ordered, i) =>
    ordered.slice(0, takes[i] ?? 0),
  );

  const eligibleByStratum = new Map<JudgeDecisionStratum, number>(
    JUDGE_DECISION_STRATA.map(stratum => [stratum, 0]),
  );
  for (const pool of orderedSlices) {
    for (const entry of pool) {
      eligibleByStratum.set(entry.pair.stratum, eligibleByStratum.get(entry.pair.stratum)! + 1);
    }
  }

  const countSampledByStratum = () => {
    const map = new Map<JudgeDecisionStratum, number>(
      JUDGE_DECISION_STRATA.map(stratum => [stratum, 0]),
    );
    for (const sliceSelection of selectedBySlice) {
      for (const entry of sliceSelection) {
        map.set(entry.pair.stratum, map.get(entry.pair.stratum)! + 1);
      }
    }
    return map;
  };

  let totalSelected = selectedBySlice.reduce((sum, list) => sum + list.length, 0);

  // Ensure every non-empty priority cluster-decision stratum gets >= 1 pair when budget permits.
  for (const targetStratum of PRIORITY_DRAW_STRATA) {
    if (eligibleByStratum.get(targetStratum)! === 0) continue;
    const sampledNow = countSampledByStratum();
    if (sampledNow.get(targetStratum)! > 0) continue;

    const selectedKeys = new Set(
      selectedBySlice.flatMap(list => list.map(item => `${item.pair.left}\0${item.pair.right}`)),
    );
    const candidates = orderedSlices
      .flatMap(list => list)
      .filter(item =>
        item.pair.stratum === targetStratum
        && !selectedKeys.has(`${item.pair.left}\0${item.pair.right}`),
      )
      .sort((a, b) => compareText(a.order, b.order));
    const best = candidates[0];
    if (!best) continue;

    const targetSlice = best.sliceIndex;
    const slicePicked = selectedBySlice[targetSlice]!;
    const replaceableIdx = (() => {
      for (let idx = slicePicked.length - 1; idx >= 0; idx--) {
        const current = slicePicked[idx]!;
        const s = current.pair.stratum;
        if (!PRIORITY_SET.has(s) || sampledNow.get(s)! >= 2) return idx;
      }
      return -1;
    })();

    if (replaceableIdx >= 0) {
      slicePicked[replaceableIdx] = best;
      slicePicked.sort((a, b) => compareText(a.order, b.order));
    } else if (
      totalSelected < recipe.draw.pair_budget
      && slicePicked.length < orderedSlices[targetSlice]!.length
    ) {
      slicePicked.push(best);
      slicePicked.sort((a, b) => compareText(a.order, b.order));
      totalSelected++;
    } else if (slicePicked.length < orderedSlices[targetSlice]!.length) {
      // Transfer 1 slot from the largest donor slice whose tail item is non-singleton.
      let donorSlice = -1;
      let donorSize = 1;
      for (let sIdx = 0; sIdx < selectedBySlice.length; sIdx++) {
        if (sIdx === targetSlice) continue;
        const donorList = selectedBySlice[sIdx]!;
        if (donorList.length <= donorSize) continue;
        const tail = donorList[donorList.length - 1]!;
        if (!PRIORITY_SET.has(tail.pair.stratum) || sampledNow.get(tail.pair.stratum)! >= 2) {
          donorSlice = sIdx;
          donorSize = donorList.length;
        }
      }
      if (donorSlice >= 0) {
        selectedBySlice[donorSlice]!.pop();
        slicePicked.push(best);
        slicePicked.sort((a, b) => compareText(a.order, b.order));
      }
    }
  }

  const finalSampledByStratum = countSampledByStratum();
  const decisionStrata: DrawStratumSummary[] = JUDGE_DECISION_STRATA.map(stratum => {
    const eligibleCount = eligibleByStratum.get(stratum)!;
    const sampledCount = finalSampledByStratum.get(stratum)!;
    return {
      stratum,
      eligible_count: eligibleCount,
      sampled_count: sampledCount,
      sampling_probability: eligibleCount === 0 ? 0 : sampledCount / eligibleCount,
    };
  });

  const sliceStrata: DrawSliceStratum[] = [];
  for (let sliceIndex = 0; sliceIndex < orderedSlices.length; sliceIndex++) {
    const pool = orderedSlices[sliceIndex]!;
    if (pool.length === 0) continue;
    const selectedSet = new Set(
      selectedBySlice[sliceIndex]!.map(entry => `${entry.pair.left}\0${entry.pair.right}`),
    );
    for (const stratum of JUDGE_DECISION_STRATA) {
      let cellEligible = 0;
      let cellSampled = 0;
      for (const entry of pool) {
        if (entry.pair.stratum !== stratum) continue;
        cellEligible++;
        if (selectedSet.has(`${entry.pair.left}\0${entry.pair.right}`)) cellSampled++;
      }
      if (cellEligible > 0) {
        sliceStrata.push({
          slice_index: sliceIndex,
          stratum,
          eligible_count: cellEligible,
          sampled_count: cellSampled,
        });
      }
    }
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
  if (
    !sampling.success
    || !validateDecisionStrataCells(grid.slices.length, recipe.draw.pair_budget, decisionStrata, sliceStrata)
  ) {
    throw new ClusterInputError("Story draw has invalid sampling evidence");
  }

  const chosen: { pair: DrawStoryPairsResult["pairs"][number]; order: string }[] = [];
  for (let sliceIndex = 0; sliceIndex < selectedBySlice.length; sliceIndex++) {
    const picked = selectedBySlice[sliceIndex]!;
    if (picked.length === 0) continue;
    const slice = grid.slices[sliceIndex]!;
    const poolLength = orderedSlices[sliceIndex]!.length;
    for (let rank = 0; rank < picked.length; rank++) {
      const { pair, order } = picked[rank]!;
      const eligible = eligibleByStratum.get(pair.stratum)!;
      const sampled = finalSampledByStratum.get(pair.stratum)!;
      chosen.push({
        pair: {
          left: pair.left,
          right: pair.right,
          cosine: pair.cosine,
          headline: pair.headline,
          score: pair.score,
          rescaled_score: pair.rescaledScore,
          bucket: slice.bucket,
          slice_low: slice.low,
          slice_high: slice.high,
          slice_pairs_available: poolLength,
          slice_pairs_judged: picked.length,
          slice_rank: rank,
          deal_index: chosen.length,
          decision_stratum: pair.stratum,
          stratum_eligible_count: eligible,
          stratum_sampled_count: sampled,
          stratum_sampling_probability: sampled / eligible,
        },
        order,
      });
    }
  }
  const pairs = chosen.sort((a, b) =>
    a.pair.slice_rank / a.pair.slice_pairs_judged - b.pair.slice_rank / b.pair.slice_pairs_judged
    || compareText(a.order, b.order)).map(one => one.pair);
  checkDeadline();
  return {
    version: CLUSTER_VERSION,
    recipe: identity,
    pairs,
    sampling: sampling.data,
    decision_strata: decisionStrata,
    slice_strata: sliceStrata,
    histogram: { stamp: identity.score_sha256, edges, counts },
    feedback_outcomes: outcomes,
    skips: [...represented.skips],
  };
}
