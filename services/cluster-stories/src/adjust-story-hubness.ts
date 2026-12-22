/** How does local k-neighbor scaling penalize generic beat hubs without splitting corroborated events? */
import { compareIdentities } from "./declare-cluster-identity";
import { clampStoryCosine, storyDot, sumStoryFloats } from "./score-story-vectors";

export type StoryHubnessItem = {
  id: string;
  urlKey: string;
  unit: Float64Array;
};

export type StoryHubnessOptions = {
  hubnessK: number;
  hubnessWeight: number;
  cloneCeiling: number;
};

export type StoryHubnessTable = {
  applied: boolean;
  windowMeanRk: number;
  meanRkById: ReadonlyMap<string, number>;
  scoreCsls(leftId: string, rightId: string, rawCosine: number): number;
};

export function buildStoryHubnessTable(
  items: readonly StoryHubnessItem[],
  options: StoryHubnessOptions,
): StoryHubnessTable {
  const { hubnessK, hubnessWeight, cloneCeiling } = options;
  const distinctUrls = new Set(items.map(item => item.urlKey)).size;
  if (hubnessWeight <= 0 || hubnessK <= 0 || distinctUrls < hubnessK + 2) {
    return {
      applied: false,
      windowMeanRk: 0,
      meanRkById: new Map(),
      scoreCsls: (_leftId, _rightId, rawCosine) => clampStoryCosine(rawCosine),
    };
  }

  const ordered = [...items].sort((left, right) => compareIdentities(left.id, right.id));
  const count = ordered.length;
  const cosMatrix = new Float64Array(count * count);
  for (let i = 0; i < count; i++) {
    cosMatrix[i * count + i] = 1;
    const leftUnit = ordered[i]!.unit;
    for (let j = i + 1; j < count; j++) {
      const cosine = clampStoryCosine(storyDot(leftUnit, ordered[j]!.unit));
      cosMatrix[i * count + j] = cosine;
      cosMatrix[j * count + i] = cosine;
    }
  }

  const rkValues = new Float64Array(count);
  for (let source = 0; source < count; source++) {
    const sourceUrl = ordered[source]!.urlKey;
    const candidates: number[] = [];
    for (let target = 0; target < count; target++) {
      if (target !== source && ordered[target]!.urlKey !== sourceUrl) {
        candidates.push(target);
      }
    }
    candidates.sort((left, right) => {
      const diff = cosMatrix[source * count + right]! - cosMatrix[source * count + left]!;
      return diff !== 0 ? diff : left - right;
    });

    // Deduplicate near-identical syndicate clones among selected neighbors so multi-outlet
    // coverage of one real event does not masquerade as cross-topic hub promiscuity.
    const selected: number[] = [];
    const seenUrls = new Set<string>();
    for (const candidate of candidates) {
      const candidateUrl = ordered[candidate]!.urlKey;
      if (seenUrls.has(candidateUrl)) continue;
      let isCloneOfSelected = false;
      for (const existing of selected) {
        if (cosMatrix[candidate * count + existing]! >= cloneCeiling) {
          isCloneOfSelected = true;
          break;
        }
      }
      if (isCloneOfSelected) continue;
      selected.push(candidate);
      seenUrls.add(candidateUrl);
      if (selected.length === hubnessK) break;
    }

    rkValues[source] = selected.length > 0
      ? sumStoryFloats(selected.length, idx => cosMatrix[source * count + selected[idx]!]!) / selected.length
      : 0;
  }

  const windowMeanRk = sumStoryFloats(count, idx => rkValues[idx]!) / count;
  const meanRkById = new Map<string, number>();
  for (let idx = 0; idx < count; idx++) {
    meanRkById.set(ordered[idx]!.id, rkValues[idx]!);
  }

  return {
    applied: true,
    windowMeanRk,
    meanRkById,
    scoreCsls(leftId: string, rightId: string, rawCosine: number): number {
      const clamped = clampStoryCosine(rawCosine);
      const rLeft = meanRkById.get(leftId);
      const rRight = meanRkById.get(rightId);
      if (rLeft === undefined || rRight === undefined) return clamped;
      return clampStoryCosine(clamped - hubnessWeight * (((rLeft + rRight) / 2) - windowMeanRk));
    },
  };
}
