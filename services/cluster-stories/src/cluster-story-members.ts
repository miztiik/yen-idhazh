/** Apply the strongest available merge and recheck only its candidate neighbors. */
import { ClusterDeadlineError } from "./cluster-errors";
import type { Article, MergesByTrigger, MergesVetoedByGuard, MergeTrigger } from "./declare-cluster-contracts";
import { evaluateStoryMergeOutcome, mergeStoryMembers } from "./evaluate-story-merge";
import type { StoryMergeCluster, StoryMergeGuards } from "./evaluate-story-merge";
import { compareStoryStrength } from "./order-story-members";
import { prepareStoryClusterGuards, scoreStoryClusterPair } from "./score-story-window";
import type { StoryPairScore, StoryScoring } from "./score-story-window";
import { storyNorm, unitStoryVector } from "./score-story-vectors";

type Merge = {
  score: number;
  rawCosine: number;
  trigger: MergeTrigger;
  sameOutlet: boolean;
  weakestLeft: string;
  weakestRight: string;
  leftId: number;
  left: Article;
  rightId: number;
  right: Article;
};
export type MergeTraceStep = {
  leftMembers: string[];
  rightMembers: string[];
  anchorLeft: string;
  anchorRight: string;
  weakestLeft: string;
  weakestRight: string;
  score: number;
  rawCosine: number;
  trigger: MergeTrigger;
  sameOutlet: boolean;
};
const compareMerges = (left: Merge, right: Merge) => right.score - left.score
  || compareStoryStrength(left.left, right.left)
  || compareStoryStrength(left.right, right.right)
  || left.leftId - right.leftId || left.rightId - right.rightId;

function pushMerge(heap: Merge[], entry: Merge): void {
  let index = heap.length;
  heap.push(entry);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (compareMerges(entry, heap[parent]!) >= 0) break;
    heap[index] = heap[parent]!;
    index = parent;
  }
  heap[index] = entry;
}

function popMerge(heap: Merge[]): Merge {
  const first = heap[0]!;
  const tail = heap.pop()!;
  if (!heap.length) return first;
  let index = 0;
  while (index * 2 + 1 < heap.length) {
    let child = index * 2 + 1;
    if (child + 1 < heap.length && compareMerges(heap[child + 1]!, heap[child]!) < 0) child++;
    if (compareMerges(tail, heap[child]!) <= 0) break;
    heap[index] = heap[child]!;
    index = child;
  }
  heap[index] = tail;
  return first;
}

export function checkStoryClusterDeadline(deadline: number): void {
  if (performance.now() >= deadline) throw new ClusterDeadlineError("Story cluster work exceeded its configured deadline");
}

const pairKey = (left: string, right: string) => left < right ? `${left}\0${right}` : `${right}\0${left}`;

function readTitleUnits(scoring: StoryScoring, titles: ReadonlyMap<string, readonly number[]>): Map<string, Float64Array> {
  const units = new Map<string, Float64Array>();
  if (!scoring.recipe.policy.use_title_vectors) return units;
  let width: number | undefined;
  for (const id of scoring.vectors.keys()) {
    const raw = titles.get(id);
    if (!raw?.length) continue;
    const norm = storyNorm(raw);
    if (norm <= 0) continue;
    width ??= raw.length;
    if (raw.length === width) units.set(id, unitStoryVector(raw, norm));
  }
  return units;
}

export function clusterStoryMembersWithTriggers(
  scoring: StoryScoring,
  rawTitleVectors: ReadonlyMap<string, readonly number[]>,
  deadline: number,
  options?: { blockedPairs?: ReadonlySet<string> },
): {
  groups: string[][];
  mergesByTrigger: MergesByTrigger;
  mergesVetoedByGuard: MergesVetoedByGuard;
  mergeTrace: MergeTraceStep[];
  anchorVetoPairs: Set<string>;
} {
  const today = scoring.today.map(({ article }) => article.item_id);
  const earlier = [...scoring.earlierIds].sort();
  const ids = [...today, ...earlier];
  const active = new Map<number, StoryMergeCluster>();
  const adjacent = new Map<number, Set<number>>();
  const heap: Merge[] = [];
  const mergesByTrigger: MergesByTrigger = {
    headline: 0, singleton_cosine: 0, centroid_guard: 0, title_relax: 0,
  };
  const mergesVetoedByGuard: MergesVetoedByGuard = {
    anchor: 0, same_outlet: 0, diameter: 0,
  };
  const mergeTrace: MergeTraceStep[] = [];
  const anchorVetoPairs = new Set<string>();
  const seenVetoWitnesses = new Set<string>();
  const policy = scoring.recipe.policy;
  const titleVectors = readTitleUnits(scoring, rawTitleVectors);
  const { hubness, anchorsById } = prepareStoryClusterGuards(scoring);
  const mergeGuards: StoryMergeGuards = {
    outletById: scoring.outletById,
    anchorsById,
    blockedPairs: options?.blockedPairs,
  };
  const candidateFloor = titleVectors.size ? policy.relax_member_min : policy.guard_member_min;
  let nextId = ids.length;
  ids.forEach((id, index) => {
    const title = titleVectors.get(id);
    active.set(index, {
      members: [id], full: { sum: scoring.vectors.get(id)!.unit, norm: 1 },
      title: title ? { sum: title, norm: 1 } : undefined,
      hasToday: index < today.length, strongest: scoring.byId.get(id)!.article,
    });
    adjacent.set(index, new Set());
  });

  const todayPairs = new Map<string, StoryPairScore>();
  const earlierPairs = new Map<string, StoryPairScore | null>();
  function pair(left: string, right: string): StoryPairScore | null {
    const key = pairKey(left, right);
    if (!scoring.earlierIds.has(left) || !scoring.earlierIds.has(right)) return todayPairs.get(key) ?? null;
    const cached = earlierPairs.get(key);
    if (cached !== undefined) return cached;
    const terms = scoreStoryClusterPair(left, right, scoring, hubness);
    earlierPairs.set(key, terms);
    return terms;
  }

  function enqueue(leftId: number, rightId: number): void {
    const left = active.get(leftId)!, right = active.get(rightId)!;
    const outcome = evaluateStoryMergeOutcome(left, right, policy, titleVectors, pair, mergeGuards);
    if (outcome.kind === "veto") {
      const witnessKey = pairKey(outcome.witnessLeft, outcome.witnessRight);
      if (outcome.guard === "anchor") anchorVetoPairs.add(witnessKey);
      if (!seenVetoWitnesses.has(witnessKey)) {
        seenVetoWitnesses.add(witnessKey);
        mergesVetoedByGuard[outcome.guard]++;
      }
      return;
    }
    if (outcome.kind !== "merge") return;
    const { score, rawCosine, trigger, weakestLeft, weakestRight, sameOutlet } = outcome;
    pushMerge(heap, compareStoryStrength(left.strongest, right.strongest) <= 0
      ? {
        score, rawCosine, trigger, sameOutlet, weakestLeft, weakestRight,
        leftId, left: left.strongest, rightId, right: right.strongest,
      }
      : {
        score, rawCosine, trigger, sameOutlet, weakestLeft, weakestRight,
        leftId: rightId, left: right.strongest, rightId: leftId, right: left.strongest,
      });
  }

  for (let leftId = 0; leftId < today.length; leftId++) {
    const left = ids[leftId]!;
    for (let rightId = leftId + 1; rightId < ids.length; rightId++) {
      checkStoryClusterDeadline(deadline);
      const right = ids[rightId]!;
      const terms = scoreStoryClusterPair(left, right, scoring, hubness);
      if (!terms || (!terms.headline && terms.score < candidateFloor)) continue;
      todayPairs.set(pairKey(left, right), terms);
      adjacent.get(leftId)!.add(rightId);
      adjacent.get(rightId)!.add(leftId);
      enqueue(leftId, rightId);
    }
  }

  while (heap.length) {
    checkStoryClusterDeadline(deadline);
    const { leftId, rightId, score, rawCosine, trigger, sameOutlet, weakestLeft, weakestRight } = popMerge(heap);
    if (!active.has(leftId) || !active.has(rightId)) continue;
    const leftCluster = active.get(leftId)!;
    const rightCluster = active.get(rightId)!;
    mergesByTrigger[trigger]++;
    mergeTrace.push({
      leftMembers: [...leftCluster.members],
      rightMembers: [...rightCluster.members],
      anchorLeft: leftCluster.strongest.item_id,
      anchorRight: rightCluster.strongest.item_id,
      weakestLeft,
      weakestRight,
      score,
      rawCosine,
      trigger,
      sameOutlet,
    });
    const mergedId = nextId++;
    active.set(mergedId, mergeStoryMembers(leftCluster, rightCluster));
    active.delete(leftId);
    active.delete(rightId);
    const neighbors = new Set([...adjacent.get(leftId)!, ...adjacent.get(rightId)!]);
    adjacent.delete(leftId);
    adjacent.delete(rightId);
    neighbors.delete(leftId);
    neighbors.delete(rightId);
    adjacent.set(mergedId, neighbors);
    for (const neighbor of neighbors) {
      const links = adjacent.get(neighbor)!;
      links.delete(leftId);
      links.delete(rightId);
      links.add(mergedId);
      checkStoryClusterDeadline(deadline);
      enqueue(mergedId, neighbor);
    }
  }
  const groups = [...active.values()].filter(cluster => cluster.hasToday).map(cluster => cluster.members);
  return { groups, mergesByTrigger, mergesVetoedByGuard, mergeTrace, anchorVetoPairs };
}

export function clusterStoryMembers(
  scoring: StoryScoring,
  rawTitleVectors: ReadonlyMap<string, readonly number[]>,
  deadline: number,
): string[][] {
  return clusterStoryMembersWithTriggers(scoring, rawTitleVectors, deadline).groups;
}
