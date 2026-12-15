/** Decide whether two active story centroids can join without a weak member or contradicting anchor. */
import { compareEventAnchors } from "./compare-event-anchors";
import type { Article, MergeGuardVeto, MergeTrigger, Recipe } from "./declare-cluster-contracts";
import type { EventAnchors } from "./extract-event-anchors";
import { compareStoryStrength } from "./order-story-members";
import type { StoryPairScore } from "./score-story-window";
import { addStoryVectors, clampStoryCosine, storyDot, storyNorm } from "./score-story-vectors";
import { publishedCasefold } from "./story-unicode";

type Centroid = { sum: Float64Array; norm: number };
export type StoryMergeCluster = {
  members: string[];
  full: Centroid;
  title?: Centroid;
  hasToday: boolean;
  strongest: Article;
};
export type StoryMergeGuards = {
  outletById: ReadonlyMap<string, string>;
  anchorsById: ReadonlyMap<string, EventAnchors>;
  blockedPairs?: ReadonlySet<string>;
};
export type StoryMergeDecision = { score: number; trigger: MergeTrigger };
export type StoryMergeOutcome =
  | {
    kind: "merge";
    score: number;
    trigger: MergeTrigger;
    weakestLeft: string;
    weakestRight: string;
    rawCosine: number;
    sameOutlet: boolean;
  }
  | { kind: "veto"; guard: MergeGuardVeto; witnessLeft: string; witnessRight: string }
  | { kind: "reject" };

const unorderedPairKey = (left: string, right: string) => left < right ? `${left}\0${right}` : `${right}\0${left}`;

function addCentroids(left: Centroid, right: Centroid): Centroid {
  const sum = addStoryVectors(left.sum, right.sum);
  const norm = storyNorm(sum);
  return { sum, norm: norm === 0 ? 1 : norm };
}

const centroidCosine = (left: Centroid, right: Centroid) =>
  storyDot(left.sum, right.sum) / (left.norm * right.norm);

export function mergeStoryMembers(left: StoryMergeCluster, right: StoryMergeCluster): StoryMergeCluster {
  return {
    members: [...left.members, ...right.members],
    full: addCentroids(left.full, right.full),
    title: left.title && right.title ? addCentroids(left.title, right.title) : undefined,
    hasToday: left.hasToday || right.hasToday,
    strongest: compareStoryStrength(left.strongest, right.strongest) <= 0 ? left.strongest : right.strongest,
  };
}

function medianScore(scores: number[]): number {
  const copy = [...scores].sort((left, right) => left - right);
  const middle = Math.floor(copy.length / 2);
  return copy.length % 2 ? copy[middle]! : (copy[middle - 1]! + copy[middle]!) / 2;
}

function isSameOutletUnion(
  left: StoryMergeCluster,
  right: StoryMergeCluster,
  guards?: StoryMergeGuards,
): boolean {
  if (!guards) return false;
  let sharedOutlet: string | undefined;
  for (const id of [...left.members, ...right.members]) {
    const rawOutlet = guards.outletById.get(id);
    if (!rawOutlet) return false;
    const normalized = publishedCasefold(rawOutlet).trim();
    if (sharedOutlet === undefined) sharedOutlet = normalized;
    else if (sharedOutlet !== normalized) return false;
  }
  return sharedOutlet !== undefined;
}

export function evaluateStoryMergeOutcome(
  left: StoryMergeCluster,
  right: StoryMergeCluster,
  policy: Recipe["policy"],
  titleVectors: ReadonlyMap<string, Float64Array>,
  pair: (left: string, right: string) => StoryPairScore | null,
  guards?: StoryMergeGuards,
): StoryMergeOutcome {
  if (!left.hasToday && !right.hasToday) return { kind: "reject" };

  const titleCentroid = left.title && right.title ? Math.min(1, centroidCosine(left.title, right.title)) : null;
  const titleVetoes = (full: number) =>
    titleCentroid !== null && full < policy.veto_full_ceiling && titleCentroid < policy.veto_title_below;
  const sameOutletOnly = isSameOutletUnion(left, right, guards);

  if (left.members.length === 1 && right.members.length === 1) {
    const one = left.members[0]!, other = right.members[0]!;
    if (guards?.blockedPairs?.has(unorderedPairKey(one, other))) return { kind: "reject" };
    const terms = pair(one, other);
    if (!terms) return { kind: "reject" };
    if (terms.headline) {
      return {
        kind: "merge", score: 1, trigger: "headline",
        weakestLeft: one, weakestRight: other, rawCosine: terms.cosine, sameOutlet: sameOutletOnly,
      };
    }
    if (terms.score < policy.floor_min || titleVetoes(terms.score)) return { kind: "reject" };

    if (sameOutletOnly && policy.same_outlet_floor_delta > 0) {
      const sameOutletFloor = Math.min(1, policy.floor_min + policy.same_outlet_floor_delta);
      if (terms.score < sameOutletFloor) {
        return { kind: "veto", guard: "same_outlet", witnessLeft: one, witnessRight: other };
      }
    }
    if (guards) {
      const leftAnchors = guards.anchorsById.get(one);
      const rightAnchors = guards.anchorsById.get(other);
      if (leftAnchors && rightAnchors) {
        const conservative = Math.min(terms.cosine, terms.score);
        const anchorCheck = compareEventAnchors(leftAnchors, rightAnchors, conservative, policy);
        if (anchorCheck.status === "veto") {
          return { kind: "veto", guard: "anchor", witnessLeft: one, witnessRight: other };
        }
      }
    }
    return {
      kind: "merge", score: terms.score, trigger: "singleton_cosine",
      weakestLeft: one, weakestRight: other, rawCosine: terms.cosine, sameOutlet: sameOutletOnly,
    };
  }

  const canRelaxStage1 = titleCentroid !== null && titleCentroid >= policy.match_title_centroid_min;
  const stage1HardFloor = canRelaxStage1 ? policy.relax_member_min : policy.guard_member_min;
  const crossScores: number[] = [];
  let hubnessDeltaSum = 0;
  let anyHeadline = false, allHeadlines = true, weakestWithoutHeadline = 1;
  let weakestRawCosine = 1;
  let rawWitnessLeft = left.members[0]!, rawWitnessRight = right.members[0]!;
  let weakestTitleCosine: number | null = null;
  let titleWitnessLeft = left.members[0]!, titleWitnessRight = right.members[0]!;
  let anchorWitness: { left: string; right: string } | null = null;

  for (const one of left.members) {
    const oneTitle = titleVectors.get(one);
    const oneAnchors = guards?.anchorsById.get(one);
    for (const other of right.members) {
      if (guards?.blockedPairs?.has(unorderedPairKey(one, other))) return { kind: "reject" };
      const terms = pair(one, other);
      if (!terms) return { kind: "reject" };
      crossScores.push(terms.score);
      hubnessDeltaSum += terms.score - policy.cosine_weight * terms.cosine;
      if (terms.headline) {
        anyHeadline = true;
      } else {
        allHeadlines = false;
        if (terms.score < stage1HardFloor) return { kind: "reject" };
        if (terms.score < weakestWithoutHeadline) weakestWithoutHeadline = terms.score;
        if (terms.cosine < weakestRawCosine) {
          weakestRawCosine = terms.cosine;
          rawWitnessLeft = one;
          rawWitnessRight = other;
        }
        const otherTitle = titleVectors.get(other);
        if (oneTitle && otherTitle) {
          const titleCos = storyDot(oneTitle, otherTitle);
          if (weakestTitleCosine === null || titleCos < weakestTitleCosine) {
            weakestTitleCosine = titleCos;
            titleWitnessLeft = one;
            titleWitnessRight = other;
          }
        }
        if (anchorWitness === null && oneAnchors) {
          const otherAnchors = guards?.anchorsById.get(other);
          if (otherAnchors) {
            const conservative = Math.min(terms.cosine, terms.score);
            if (compareEventAnchors(oneAnchors, otherAnchors, conservative, policy).status === "veto") {
              anchorWitness = { left: one, right: other };
            }
          }
        }
      }
    }
  }
  if (allHeadlines) {
    return {
      kind: "merge", score: 1, trigger: "headline",
      weakestLeft: left.strongest.item_id, weakestRight: right.strongest.item_id,
      rawCosine: 1, sameOutlet: sameOutletOnly,
    };
  }

  const relaxed = weakestWithoutHeadline < policy.guard_member_min;
  if (relaxed) {
    for (const one of left.members) {
      const oneTitle = titleVectors.get(one);
      if (!oneTitle) return { kind: "reject" };
      for (const other of right.members) {
        const otherTitle = titleVectors.get(other);
        if (!otherTitle || storyDot(oneTitle, otherTitle) < policy.guard_title_pair_min) {
          return { kind: "reject" };
        }
      }
    }
  }

  const rawCentroid = Math.min(1, policy.cosine_weight * centroidCosine(left.full, right.full));
  const meanHubnessDelta = crossScores.length > 0 ? hubnessDeltaSum / crossScores.length : 0;
  const centroid = clampStoryCosine(rawCentroid + meanHubnessDelta);
  if (titleVetoes(centroid)) return { kind: "reject" };

  const median = medianScore(crossScores);
  const passesStandard = centroid >= policy.floor_min && median >= policy.match_member_median_min;
  const passesHeadline = anyHeadline && centroid >= policy.match_member_median_min;
  if (!passesStandard && !passesHeadline) return { kind: "reject" };

  if (sameOutletOnly && !anyHeadline && policy.same_outlet_floor_delta > 0) {
    const sameOutletFloor = Math.min(1, policy.floor_min + policy.same_outlet_floor_delta);
    const sameOutletMedian = Math.min(1, policy.match_member_median_min + policy.same_outlet_floor_delta);
    if (relaxed || centroid < sameOutletFloor || median < sameOutletMedian) {
      return {
        kind: "veto",
        guard: "same_outlet",
        witnessLeft: left.strongest.item_id,
        witnessRight: right.strongest.item_id,
      };
    }
  }
  if (anchorWitness !== null) {
    return { kind: "veto", guard: "anchor", witnessLeft: anchorWitness.left, witnessRight: anchorWitness.right };
  }
  const minAllPairsFloor = relaxed
    ? Math.min(policy.relax_all_pairs_cosine, policy.min_all_pairs_cosine)
    : policy.min_all_pairs_cosine;
  if (weakestRawCosine < minAllPairsFloor) {
    return { kind: "veto", guard: "diameter", witnessLeft: rawWitnessLeft, witnessRight: rawWitnessRight };
  }
  if (weakestTitleCosine !== null && weakestTitleCosine < policy.min_all_title_pairs_cosine) {
    return { kind: "veto", guard: "diameter", witnessLeft: titleWitnessLeft, witnessRight: titleWitnessRight };
  }

  if (passesStandard) {
    return {
      kind: "merge",
      score: centroid,
      trigger: relaxed ? "title_relax" : "centroid_guard",
      weakestLeft: rawWitnessLeft,
      weakestRight: rawWitnessRight,
      rawCosine: weakestRawCosine,
      sameOutlet: sameOutletOnly,
    };
  }
  return {
    kind: "merge",
    score: Math.max(centroid, policy.floor_min),
    trigger: "headline",
    weakestLeft: rawWitnessLeft,
    weakestRight: rawWitnessRight,
    rawCosine: weakestRawCosine,
    sameOutlet: sameOutletOnly,
  };
}

export function evaluateStoryMergeDecision(
  left: StoryMergeCluster,
  right: StoryMergeCluster,
  policy: Recipe["policy"],
  titleVectors: ReadonlyMap<string, Float64Array>,
  pair: (left: string, right: string) => StoryPairScore | null,
  guards?: StoryMergeGuards,
): StoryMergeDecision | null {
  const outcome = evaluateStoryMergeOutcome(left, right, policy, titleVectors, pair, guards);
  return outcome.kind === "merge" ? { score: outcome.score, trigger: outcome.trigger } : null;
}

export function evaluateStoryMerge(
  left: StoryMergeCluster,
  right: StoryMergeCluster,
  policy: Recipe["policy"],
  titleVectors: ReadonlyMap<string, Float64Array>,
  pair: (left: string, right: string) => StoryPairScore | null,
  guards?: StoryMergeGuards,
): number | null {
  return evaluateStoryMergeDecision(left, right, policy, titleVectors, pair, guards)?.score ?? null;
}
