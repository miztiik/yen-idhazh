/** Decide whether two active story centroids can join without a weak member. */
import type { Article, Recipe } from "./declare-cluster-contracts";
import { compareStoryStrength } from "./order-story-members";
import type { StoryPairScore } from "./score-story-window";
import { addStoryVectors, storyDot, storyNorm } from "./score-story-vectors";

type Centroid = { sum: Float64Array; norm: number };
export type StoryMergeCluster = {
  members: string[];
  full: Centroid;
  title?: Centroid;
  hasToday: boolean;
  strongest: Article;
};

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
  scores.sort((left, right) => left - right);
  const middle = Math.floor(scores.length / 2);
  return scores.length % 2 ? scores[middle]! : (scores[middle - 1]! + scores[middle]!) / 2;
}

export function evaluateStoryMerge(
  left: StoryMergeCluster,
  right: StoryMergeCluster,
  policy: Recipe["policy"],
  titleVectors: ReadonlyMap<string, Float64Array>,
  pair: (left: string, right: string) => StoryPairScore | null,
): number | null {
  if (!left.hasToday && !right.hasToday) return null;

  const titleCentroid = left.title && right.title ? Math.min(1, centroidCosine(left.title, right.title)) : null;
  const titleVetoes = (full: number) =>
    titleCentroid !== null && full < policy.veto_full_ceiling && titleCentroid < policy.veto_title_below;
  if (left.members.length === 1 && right.members.length === 1) {
    const terms = pair(left.members[0]!, right.members[0]!);
    if (!terms) return null;
    if (terms.headline) return 1;
    return terms.score < policy.floor_min || titleVetoes(terms.score) ? null : terms.score;
  }

  const canRelax = titleCentroid !== null && titleCentroid >= policy.match_title_centroid_min;
  const hardFloor = canRelax ? policy.relax_member_min : policy.guard_member_min;
  const crossScores: number[] = [];
  let anyHeadline = false, allHeadlines = true, weakestWithoutHeadline = 1;
  for (const one of left.members) {
    for (const other of right.members) {
      const terms = pair(one, other);
      if (!terms) return null;
      if (terms.headline) {
        anyHeadline = true;
      } else {
        allHeadlines = false;
        if (terms.score < hardFloor) return null;
        if (terms.score < weakestWithoutHeadline) weakestWithoutHeadline = terms.score;
      }
      crossScores.push(terms.score);
    }
  }
  if (allHeadlines) return 1;

  if (weakestWithoutHeadline < policy.guard_member_min) {
    for (const one of left.members) {
      const title = titleVectors.get(one)!;
      for (const other of right.members) {
        if (storyDot(title, titleVectors.get(other)!) < policy.guard_title_pair_min) return null;
      }
    }
  }

  const centroid = Math.min(1, policy.cosine_weight * centroidCosine(left.full, right.full));
  if (titleVetoes(centroid)) return null;
  if (anyHeadline && centroid >= policy.match_member_median_min) return Math.max(centroid, policy.floor_min);
  if (centroid >= policy.floor_min && medianScore(crossScores) >= policy.match_member_median_min) return centroid;
  return null;
}
