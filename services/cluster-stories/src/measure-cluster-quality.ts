/** Measure intrinsic vector-space geometry and extrinsic event-partition purity. */
import { ClusterInputError } from "./cluster-errors";
import { DEFAULT_CLUSTER_TOPOLOGY, type ClusterTopology } from "./declare-cluster-contracts";
import { compareIdentities } from "./declare-cluster-identity";
import { clampStoryCosine, storyNorm, sumStoryFloats, unitStoryVector } from "./score-story-vectors";

const DBCV_MIN_CLUSTER_SIZE = 3; // Trees smaller than 3 vertices have zero internal MST nodes (degree > 1).
const HUBNESS_NEIGHBOR_K = 10; // Fixed neighborhood order k=10 defined by hubness_skewness_k10.
const HUBNESS_MIN_WINDOW = 12; // Require at least k + 2 items so k-occurrence counts can vary.

export type OverlapPairMetrics = {
  overlap_pair_precision: number;
  overlap_pair_recall: number;
  overlap_pair_f1: number;
  shared_gold_pairs: number;
  disjoint_gold_pairs: number;
};

export type ExtrinsicClusterMetrics = {
  b_cubed_precision: number;
  b_cubed_recall: number;
  b_cubed_f1: number;
  ceaf_e_f1: number;
  overlap_pair_f1: number | null;
  mixed_event_cluster_rate: number;
};

export type ClusterQualityReport = {
  topology: ClusterTopology;
  extrinsic: ExtrinsicClusterMetrics | null;
};

function neumaierDot(left: Float64Array, right: Float64Array): number {
  let total = 0;
  let correction = 0;
  for (let index = 0; index < left.length; index++) {
    const value = left[index]! * right[index]!;
    const next = total + value;
    correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  return correction !== 0 && Number.isFinite(correction) ? total + correction : total;
}

function hasSetOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const label of smaller) {
    if (larger.has(label)) return true;
  }
  return false;
}

export function overlapPairMetrics(
  gold: ReadonlyMap<string, ReadonlySet<string>>,
  predicted: ReadonlyMap<string, ReadonlySet<string>>,
): OverlapPairMetrics {
  if (gold.size !== predicted.size) {
    throw new ClusterInputError("gold/prediction article coverage differs or gold membership is empty");
  }
  for (const [id, labels] of gold) {
    if (!predicted.has(id) || labels.size === 0) {
      throw new ClusterInputError("gold/prediction article coverage differs or gold membership is empty");
    }
  }
  for (const labels of predicted.values()) {
    if (labels.size === 0) throw new ClusterInputError("prediction membership is empty");
  }
  const ids = [...gold.keys()].sort(compareIdentities);
  let truePositive = 0, falsePositive = 0, falseNegative = 0, trueNegative = 0;
  for (let index = 0; index < ids.length; index++) {
    const left = ids[index]!;
    const goldLeft = gold.get(left)!;
    const predLeft = predicted.get(left)!;
    for (let other = index + 1; other < ids.length; other++) {
      const right = ids[other]!;
      const actual = hasSetOverlap(goldLeft, gold.get(right)!);
      const proposed = hasSetOverlap(predLeft, predicted.get(right)!);
      if (actual && proposed) truePositive++;
      else if (proposed) falsePositive++;
      else if (actual) falseNegative++;
      else trueNegative++;
    }
  }
  const sharedGold = truePositive + falseNegative;
  const disjointGold = trueNegative + falsePositive;
  if (sharedGold === 0 || disjointGold === 0) {
    throw new ClusterInputError("overlap evaluation requires both shared and disjoint gold pairs");
  }
  const precision = truePositive + falsePositive > 0 ? truePositive / (truePositive + falsePositive) : 0;
  const recall = truePositive / sharedGold;
  const overlapPairF1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    overlap_pair_precision: precision,
    overlap_pair_recall: recall,
    overlap_pair_f1: overlapPairF1,
    shared_gold_pairs: sharedGold,
    disjoint_gold_pairs: disjointGold,
  };
}

function normalizePartition(clusters: readonly (readonly string[])[]): string[][] {
  const seen = new Set<string>();
  const normalized: string[][] = [];
  for (const cluster of clusters) {
    if (cluster.length === 0) throw new ClusterInputError("Cluster partition must not contain empty clusters");
    const sorted = [...cluster].sort(compareIdentities);
    for (const id of sorted) {
      if (seen.has(id)) throw new ClusterInputError(`Duplicate article ID in partition: ${id}`);
      seen.add(id);
    }
    normalized.push(sorted);
  }
  normalized.sort((left, right) => compareIdentities(left[0]!, right[0]!));
  return normalized;
}

export function partitionToMembership(
  clusters: readonly (readonly string[])[],
  labelPrefix = "cluster",
): Map<string, Set<string>> {
  const normalized = normalizePartition(clusters);
  const membership = new Map<string, Set<string>>();
  normalized.forEach((members, index) => {
    const label = `${labelPrefix}-${index}`;
    for (const id of members) membership.set(id, new Set([label]));
  });
  return membership;
}

function computeSilhouette(
  itemCount: number,
  clusters: readonly (readonly number[])[],
  clusterOfItem: Int32Array,
  distMatrix: Float64Array,
): { grouped: number | null; all: number | null } {
  const clusterCount = clusters.length;
  if (clusterCount < 2 || clusterCount >= itemCount) return { grouped: null, all: null };
  const scores = new Float64Array(itemCount);
  const groupedIndices: number[] = [];
  for (let item = 0; item < itemCount; item++) {
    const ownClusterIndex = clusterOfItem[item]!;
    const ownCluster = clusters[ownClusterIndex]!;
    if (ownCluster.length < 2) {
      scores[item] = 0;
      continue;
    }
    groupedIndices.push(item);
    const intra = sumStoryFloats(ownCluster.length, idx => distMatrix[item * itemCount + ownCluster[idx]!]!)
      / (ownCluster.length - 1);
    let nearestInter = Infinity;
    for (let otherIndex = 0; otherIndex < clusterCount; otherIndex++) {
      if (otherIndex === ownClusterIndex) continue;
      const otherCluster = clusters[otherIndex]!;
      const meanDist = sumStoryFloats(otherCluster.length, idx => distMatrix[item * itemCount + otherCluster[idx]!]!)
        / otherCluster.length;
      if (meanDist < nearestInter) nearestInter = meanDist;
    }
    const denom = Math.max(intra, nearestInter);
    scores[item] = denom <= 0 ? 0 : clampStoryCosine((nearestInter - intra) / denom);
  }
  if (groupedIndices.length === 0) return { grouped: null, all: null };
  const groupedSum = sumStoryFloats(groupedIndices.length, idx => scores[groupedIndices[idx]!]!);
  const allSum = sumStoryFloats(itemCount, idx => scores[idx]!);
  return {
    grouped: clampStoryCosine(groupedSum / groupedIndices.length),
    all: clampStoryCosine(allSum / itemCount),
  };
}

function computeDaviesBouldin(
  width: number,
  units: readonly Float64Array[],
  clusters: readonly (readonly number[])[],
): number | null {
  const multi = clusters.filter(cluster => cluster.length >= 2);
  if (multi.length < 2) return null;
  const centroids: Float64Array[] = [];
  const scatters = new Float64Array(multi.length);
  for (let index = 0; index < multi.length; index++) {
    const members = multi[index]!;
    const sum = new Float64Array(width);
    for (let dim = 0; dim < width; dim++) {
      sum[dim] = sumStoryFloats(members.length, m => units[members[m]!]![dim]!);
    }
    const norm = storyNorm(sum);
    if (norm <= 0) return null;
    const centroid = unitStoryVector(sum, norm);
    centroids.push(centroid);
    scatters[index] = sumStoryFloats(members.length, m =>
      Math.max(0, 1 - clampStoryCosine(neumaierDot(units[members[m]!]!, centroid))),
    ) / members.length;
  }
  const worstRatios = new Float64Array(multi.length);
  for (let left = 0; left < multi.length; left++) {
    let worst = -Infinity;
    for (let right = 0; right < multi.length; right++) {
      if (left === right) continue;
      const separation = Math.max(0, 1 - clampStoryCosine(neumaierDot(centroids[left]!, centroids[right]!)));
      if (separation <= 0) return null;
      const ratio = (scatters[left]! + scatters[right]!) / separation;
      if (ratio > worst) worst = ratio;
    }
    worstRatios[left] = worst;
  }
  const dbi = sumStoryFloats(multi.length, idx => worstRatios[idx]!) / multi.length;
  return Number.isFinite(dbi) && dbi >= 0 ? dbi : null;
}

function computeCalinskiHarabasz(
  width: number,
  units: readonly Float64Array[],
  clusters: readonly (readonly number[])[],
): number | null {
  const itemCount = units.length;
  const clusterCount = clusters.length;
  if (clusterCount <= 1 || clusterCount >= itemCount) return null;
  const globalMean = new Float64Array(width);
  for (let dim = 0; dim < width; dim++) {
    globalMean[dim] = sumStoryFloats(itemCount, idx => units[idx]![dim]!) / itemCount;
  }
  const betweenTerms = new Float64Array(clusterCount);
  const withinTerms: number[] = [];
  for (let index = 0; index < clusterCount; index++) {
    const members = clusters[index]!;
    const clusterMean = new Float64Array(width);
    for (let dim = 0; dim < width; dim++) {
      clusterMean[dim] = sumStoryFloats(members.length, m => units[members[m]!]![dim]!) / members.length;
    }
    betweenTerms[index] = members.length * sumStoryFloats(width, dim => {
      const diff = clusterMean[dim]! - globalMean[dim]!;
      return diff * diff;
    });
    if (members.length >= 2) {
      for (const member of members) {
        const unit = units[member]!;
        withinTerms.push(sumStoryFloats(width, dim => {
          const diff = unit[dim]! - clusterMean[dim]!;
          return diff * diff;
        }));
      }
    }
  }
  const traceWithin = sumStoryFloats(withinTerms.length, idx => withinTerms[idx]!);
  if (traceWithin <= 0) return null;
  const traceBetween = sumStoryFloats(clusterCount, idx => betweenTerms[idx]!);
  const ch = (traceBetween / traceWithin) * ((itemCount - clusterCount) / (clusterCount - 1));
  return Number.isFinite(ch) && ch >= 0 ? ch : null;
}

function findDisjointRoot(parents: Int32Array, node: number): number {
  let root = node;
  while (parents[root]! !== root) root = parents[root]!;
  let cursor = node;
  while (cursor !== root) {
    const next = parents[cursor]!;
    parents[cursor] = root;
    cursor = next;
  }
  return root;
}

function computeDbcv(
  width: number,
  itemCount: number,
  clusters: readonly (readonly number[])[],
  distMatrix: Float64Array,
): number | null {
  const dense = clusters.filter(cluster => cluster.length >= DBCV_MIN_CLUSTER_SIZE);
  if (dense.length < 2 || itemCount === 0) return null;
  const coreDist = new Float64Array(itemCount);
  const internalNodesByCluster: number[][] = [];
  const dsc = new Float64Array(dense.length);

  for (let clusterIdx = 0; clusterIdx < dense.length; clusterIdx++) {
    const members = dense[clusterIdx]!;
    const size = members.length;
    for (let local = 0; local < size; local++) {
      const u = members[local]!;
      const peers: number[] = [];
      let minDist = Infinity;
      for (let other = 0; other < size; other++) {
        if (local === other) continue;
        const d = distMatrix[u * itemCount + members[other]!]!;
        peers.push(d);
        if (d < minDist) minDist = d;
      }
      if (minDist <= 0) {
        coreDist[u] = 0;
      } else {
        const meanPower = sumStoryFloats(peers.length, idx => Math.exp(width * Math.log(minDist / peers[idx]!)))
          / peers.length;
        coreDist[u] = minDist * Math.pow(meanPower, -1 / width);
      }
    }

    const edges: { p: number; q: number; w: number }[] = [];
    for (let p = 0; p < size; p++) {
      const u = members[p]!;
      for (let q = p + 1; q < size; q++) {
        const v = members[q]!;
        edges.push({ p, q, w: Math.max(coreDist[u]!, coreDist[v]!, distMatrix[u * itemCount + v]!) });
      }
    }
    edges.sort((left, right) => left.w - right.w || left.p - right.p || left.q - right.q);

    const parents = new Int32Array(size);
    for (let idx = 0; idx < size; idx++) parents[idx] = idx;
    const degrees = new Int32Array(size);
    const mstEdges: { p: number; q: number; w: number }[] = [];
    for (const edge of edges) {
      const rootP = findDisjointRoot(parents, edge.p);
      const rootQ = findDisjointRoot(parents, edge.q);
      if (rootP === rootQ) continue;
      parents[rootQ] = rootP;
      degrees[edge.p] = degrees[edge.p]! + 1;
      degrees[edge.q] = degrees[edge.q]! + 1;
      mstEdges.push(edge);
      if (mstEdges.length === size - 1) break;
    }

    const internalNodes: number[] = [];
    for (let p = 0; p < size; p++) {
      if (degrees[p]! > 1) internalNodes.push(members[p]!);
    }
    internalNodesByCluster.push(internalNodes);
    const internalEdges = mstEdges.filter(edge => degrees[edge.p]! > 1 && degrees[edge.q]! > 1);
    const activeEdges = internalEdges.length > 0 ? internalEdges : mstEdges;
    let maxWeight = 0;
    for (const edge of activeEdges) {
      if (edge.w > maxWeight) maxWeight = edge.w;
    }
    dsc[clusterIdx] = maxWeight;
  }

  const validities = new Float64Array(dense.length);
  for (let left = 0; left < dense.length; left++) {
    let minSeparation = Infinity;
    const leftInternal = internalNodesByCluster[left]!;
    for (let right = 0; right < dense.length; right++) {
      if (left === right) continue;
      const rightInternal = internalNodesByCluster[right]!;
      for (const u of leftInternal) {
        for (const v of rightInternal) {
          const mreach = Math.max(coreDist[u]!, coreDist[v]!, distMatrix[u * itemCount + v]!);
          if (mreach < minSeparation) minSeparation = mreach;
        }
      }
    }
    const sparseness = dsc[left]!;
    const denom = Math.max(minSeparation, sparseness);
    validities[left] = denom <= 0 ? 0 : (minSeparation - sparseness) / denom;
  }

  const dbcv = sumStoryFloats(dense.length, idx => (dense[idx]!.length / itemCount) * validities[idx]!);
  return Number.isFinite(dbcv) ? clampStoryCosine(dbcv) : null;
}

function computeHubnessSkewness(itemCount: number, cosMatrix: Float64Array): number | null {
  if (itemCount < HUBNESS_MIN_WINDOW) return null;
  const occurrences = new Float64Array(itemCount);
  const candidates = new Int32Array(itemCount - 1);
  for (let source = 0; source < itemCount; source++) {
    let cursor = 0;
    for (let target = 0; target < itemCount; target++) {
      if (target !== source) candidates[cursor++] = target;
    }
    const ordered = Array.from(candidates);
    ordered.sort((left, right) => {
      const diff = cosMatrix[source * itemCount + right]! - cosMatrix[source * itemCount + left]!;
      return diff !== 0 ? diff : left - right;
    });
    for (let rank = 0; rank < HUBNESS_NEIGHBOR_K; rank++) {
      const neighbor = ordered[rank]!;
      occurrences[neighbor] = occurrences[neighbor]! + 1;
    }
  }
  const mean = HUBNESS_NEIGHBOR_K;
  const variance = sumStoryFloats(itemCount, idx => {
    const diff = occurrences[idx]! - mean;
    return diff * diff;
  }) / itemCount;
  const sigma = Math.sqrt(variance);
  if (sigma <= 0) return null;
  const thirdMoment = sumStoryFloats(itemCount, idx => {
    const diff = occurrences[idx]! - mean;
    return diff * diff * diff;
  }) / itemCount;
  const skewness = thirdMoment / (sigma * sigma * sigma);
  return Number.isFinite(skewness) ? skewness : null;
}

export function measureClusterTopology(
  vectors: ReadonlyMap<string, ArrayLike<number>>,
  predictedClusters: readonly (readonly string[])[],
): ClusterTopology {
  const normalizedClusters = normalizePartition(predictedClusters);
  const ids = normalizedClusters.flat().sort(compareIdentities);
  const itemCount = ids.length;
  if (itemCount === 0) return { ...DEFAULT_CLUSTER_TOPOLOGY };

  const indexById = new Map<string, number>();
  const units: Float64Array[] = [];
  let width: number | undefined;
  for (let index = 0; index < itemCount; index++) {
    const id = ids[index]!;
    const raw = vectors.get(id);
    if (!raw || raw.length === 0) {
      throw new ClusterInputError(`Missing vector for partitioned article: ${id}`);
    }
    width ??= raw.length;
    if (raw.length !== width) throw new ClusterInputError("Cluster quality vectors must share one width");
    const copy = Float64Array.from(raw);
    if (!copy.every(Number.isFinite)) throw new ClusterInputError("Cluster quality vectors must be finite");
    const norm = storyNorm(copy);
    if (norm <= 0) throw new ClusterInputError("Cluster quality vectors must be nonzero");
    indexById.set(id, index);
    units.push(unitStoryVector(copy, norm));
  }

  const indexedClusters: number[][] = [];
  const clusterOfItem = new Int32Array(itemCount);
  normalizedClusters.forEach((members, clusterIdx) => {
    const indices = members.map(id => {
      const itemIdx = indexById.get(id)!;
      clusterOfItem[itemIdx] = clusterIdx;
      return itemIdx;
    });
    indexedClusters.push(indices);
  });

  const cosMatrix = new Float64Array(itemCount * itemCount);
  const distMatrix = new Float64Array(itemCount * itemCount);
  for (let left = 0; left < itemCount; left++) {
    cosMatrix[left * itemCount + left] = 1;
    distMatrix[left * itemCount + left] = 0;
    const leftUnit = units[left]!;
    for (let right = left + 1; right < itemCount; right++) {
      const cosine = clampStoryCosine(neumaierDot(leftUnit, units[right]!));
      const distance = Math.max(0, 1 - cosine);
      cosMatrix[left * itemCount + right] = cosine;
      cosMatrix[right * itemCount + left] = cosine;
      distMatrix[left * itemCount + right] = distance;
      distMatrix[right * itemCount + left] = distance;
    }
  }

  const silhouette = computeSilhouette(itemCount, indexedClusters, clusterOfItem, distMatrix);
  return {
    silhouette_grouped: silhouette.grouped,
    silhouette_all: silhouette.all,
    davies_bouldin_index: computeDaviesBouldin(width!, units, indexedClusters),
    calinski_harabasz_index: computeCalinskiHarabasz(width!, units, indexedClusters),
    dbcv_index: computeDbcv(width!, itemCount, indexedClusters, distMatrix),
    hubness_skewness_k10: computeHubnessSkewness(itemCount, cosMatrix),
  };
}

function maximumClusterAlignment(
  goldClusters: readonly (readonly string[])[],
  predictedClusters: readonly (readonly string[])[],
): number {
  const [rowClusters, colClusters] = goldClusters.length <= predictedClusters.length
    ? [goldClusters, predictedClusters]
    : [predictedClusters, goldClusters];
  const rows = rowClusters.length;
  const cols = colClusters.length;
  const colSets = colClusters.map(members => new Set(members));
  const cost = new Float64Array(rows * cols);
  for (let row = 0; row < rows; row++) {
    const left = rowClusters[row]!;
    for (let col = 0; col < cols; col++) {
      const right = colSets[col]!;
      let overlap = 0;
      for (const id of left) {
        if (right.has(id)) overlap++;
      }
      cost[row * cols + col] = overlap === 0 ? 0 : -((2 * overlap) / (left.length + right.size));
    }
  }

  const u = new Float64Array(rows + 1);
  const v = new Float64Array(cols + 1);
  const matchedRowByCol = new Int32Array(cols + 1);
  const predecessorCol = new Int32Array(cols + 1);
  for (let row = 1; row <= rows; row++) {
    matchedRowByCol[0] = row;
    let currentCol = 0;
    const minSlack = new Float64Array(cols + 1).fill(Infinity);
    const visited = new Uint8Array(cols + 1);
    do {
      visited[currentCol] = 1;
      const activeRow = matchedRowByCol[currentCol]!;
      let delta = Infinity;
      let nextCol = 0;
      for (let col = 1; col <= cols; col++) {
        if (visited[col]) continue;
        const slack = cost[(activeRow - 1) * cols + (col - 1)]! - u[activeRow]! - v[col]!;
        if (slack < minSlack[col]!) {
          minSlack[col] = slack;
          predecessorCol[col] = currentCol;
        }
        if (minSlack[col]! < delta) {
          delta = minSlack[col]!;
          nextCol = col;
        }
      }
      for (let col = 0; col <= cols; col++) {
        if (visited[col]) {
          const heldRow = matchedRowByCol[col]!;
          u[heldRow] = u[heldRow]! + delta;
          v[col] = v[col]! - delta;
        } else {
          minSlack[col] = minSlack[col]! - delta;
        }
      }
      currentCol = nextCol;
    } while (matchedRowByCol[currentCol] !== 0);

    do {
      const prevCol = predecessorCol[currentCol]!;
      matchedRowByCol[currentCol] = matchedRowByCol[prevCol]!;
      currentCol = prevCol;
    } while (currentCol !== 0);
  }

  const matchedWeights: number[] = [];
  for (let col = 1; col <= cols; col++) {
    const row = matchedRowByCol[col]!;
    if (row > 0) matchedWeights.push(-cost[(row - 1) * cols + (col - 1)]!);
  }
  return sumStoryFloats(matchedWeights.length, idx => matchedWeights[idx]!);
}

export function measureExtrinsicQuality(
  predictedClusters: readonly (readonly string[])[],
  goldClusters: readonly (readonly string[])[],
): ExtrinsicClusterMetrics {
  const pred = normalizePartition(predictedClusters);
  const gold = normalizePartition(goldClusters);
  const predIds = pred.flat().sort(compareIdentities);
  const goldIds = gold.flat().sort(compareIdentities);
  if (predIds.length === 0 || predIds.length !== goldIds.length
    || predIds.some((id, index) => id !== goldIds[index])) {
    throw new ClusterInputError("Extrinsic cluster evaluation requires non-empty partitions over identical items");
  }

  const predByItem = new Map<string, number>();
  pred.forEach((members, idx) => { for (const id of members) predByItem.set(id, idx); });
  const goldByItem = new Map<string, number>();
  const goldSets = gold.map((members, idx) => {
    for (const id of members) goldByItem.set(id, idx);
    return new Set(members);
  });

  const itemCount = predIds.length;
  const precisions = new Float64Array(itemCount);
  const recalls = new Float64Array(itemCount);
  for (let idx = 0; idx < itemCount; idx++) {
    const id = predIds[idx]!;
    const predMembers = pred[predByItem.get(id)!]!;
    const goldSet = goldSets[goldByItem.get(id)!]!;
    let shared = 0;
    for (const peer of predMembers) {
      if (goldSet.has(peer)) shared++;
    }
    precisions[idx] = shared / predMembers.length;
    recalls[idx] = shared / goldSet.size;
  }
  const bCubedPrecision = sumStoryFloats(itemCount, idx => precisions[idx]!) / itemCount;
  const bCubedRecall = sumStoryFloats(itemCount, idx => recalls[idx]!) / itemCount;
  const bCubedF1 = bCubedPrecision + bCubedRecall > 0
    ? (2 * bCubedPrecision * bCubedRecall) / (bCubedPrecision + bCubedRecall) : 0;

  const optimalPhi4 = maximumClusterAlignment(gold, pred);
  const ceafEF1 = Math.max(0, Math.min(1, (2 * optimalPhi4) / (gold.length + pred.length)));

  const multiPred = pred.filter(members => members.length >= 2);
  let mixedClusters = 0;
  for (const members of multiPred) {
    const events = new Set<number>();
    for (const id of members) events.add(goldByItem.get(id)!);
    if (events.size >= 2) mixedClusters++;
  }
  const mixedEventClusterRate = multiPred.length === 0 ? 0 : mixedClusters / multiPred.length;

  const hasSharedGold = gold.some(members => members.length >= 2);
  const hasDisjointGold = gold.length >= 2;
  const overlapPairF1 = hasSharedGold && hasDisjointGold
    ? overlapPairMetrics(partitionToMembership(gold, "gold"), partitionToMembership(pred, "pred")).overlap_pair_f1
    : null;

  return {
    b_cubed_precision: bCubedPrecision,
    b_cubed_recall: bCubedRecall,
    b_cubed_f1: bCubedF1,
    ceaf_e_f1: ceafEF1,
    overlap_pair_f1: overlapPairF1,
    mixed_event_cluster_rate: mixedEventClusterRate,
  };
}

export function measureClusterQuality(input: {
  vectors: ReadonlyMap<string, ArrayLike<number>>;
  predictedClusters: readonly (readonly string[])[];
  goldClusters?: readonly (readonly string[])[];
}): ClusterQualityReport {
  const topology = measureClusterTopology(input.vectors, input.predictedClusters);
  const extrinsic = input.goldClusters === undefined
    ? null
    : measureExtrinsicQuality(input.predictedClusters, input.goldClusters);
  return { topology, extrinsic };
}
