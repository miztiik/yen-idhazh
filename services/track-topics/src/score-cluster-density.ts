/** How dense and separate are one clustering's points: its silhouette and its DBCV? */

type Point = readonly number[];

const distance = (a: Point, b: Point) => {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += (a[k]! - b[k]!) ** 2;
  return Math.sqrt(sum);
};

function membersByLabel(labels: readonly number[]): number[][] {
  const members: number[][] = [];
  labels.forEach((label, index) => {
    if (label >= 0) (members[label] ??= []).push(index);
  });
  return members.filter(rows => rows !== undefined);
}

/** scikit-learn's silhouette over the clustered points, a one-point cluster counting 0; null below two clusters. */
export function scoreSilhouette(points: readonly Point[], labels: readonly number[]): number | null {
  const clusters = membersByLabel(labels);
  if (clusters.length < 2) return null;
  let total = 0, counted = 0;
  const sums = new Float64Array(clusters.length);
  clusters.forEach((members, own) => {
    for (const i of members) {
      counted++;
      if (members.length === 1) continue;
      sums.fill(0);
      clusters.forEach((others, at) => {
        for (const j of others) sums[at]! += distance(points[i]!, points[j]!);
      });
      const within = sums[own]! / (members.length - 1);
      let between = Infinity;
      for (let at = 0; at < clusters.length; at++) {
        if (at !== own) between = Math.min(between, sums[at]! / clusters[at]!.length);
      }
      const value = (between - within) / Math.max(within, between);
      total += Number.isNaN(value) ? 0 : value;
    }
  });
  return total / counted;
}

/** The largest edge of the cluster's spanning tree between inner nodes, and those nodes (hdbscan's quirks kept). */
function sparseness(reach: readonly Float64Array[]) {
  const size = reach.length;
  const edges: [number, number, number][] = [];
  const best = new Float64Array(size).fill(Number.MAX_VALUE);
  const source = new Int32Array(size);
  const inTree = new Uint8Array(size);
  let current = 0;
  for (let step = 1; step < size; step++) {
    inTree[current] = 1;
    let next = 0, from = 0, lowest = Number.MAX_VALUE;
    for (let other = 0; other < size; other++) {
      if (inTree[other]) continue;
      const gap = reach[current]![other]!;
      if (gap < best[other]!) {
        best[other] = gap;
        source[other] = current;
      }
      if (best[other]! < lowest) {
        lowest = best[other]!;
        from = source[other]!;
        next = other;
      }
    }
    edges.push([from, next, lowest]);
    current = next;
  }
  // hdbscan re-roots each later edge on the first earlier node whose distance is close to the edge's.
  const rerooted = edges.map(([from, to, weight], index): [number, number, number] => {
    if (index === 0) return [from, to, weight];
    const earlier = new Set(edges.slice(0, index).flatMap(([a, b]) => [a, b]));
    const close = reach[to]!.findIndex((gap, node) =>
      node !== to && earlier.has(node) && Math.abs(gap - weight) <= 1e-8 + 1e-5 * Math.abs(weight));
    return [close < 0 ? from : close, to, weight];
  });
  const degree = new Int32Array(size);
  for (const [a, b] of rerooted) {
    degree[a]!++;
    degree[b]!++;
  }
  let inner = [...degree.keys()].filter(node => degree[node]! > 1);
  if (inner.length === 0) inner = [0];
  const held = new Set(inner);
  const between = rerooted.filter(([a, b]) => held.has(a) && held.has(b));
  const widest = (between.length > 0 ? between : rerooted).reduce((max, edge) => Math.max(max, edge[2]), -Infinity);
  return { inner, widest };
}

/** hdbscan's validity_index (DBCV), each cluster weighted by its share of all points; null below two clusters. */
export function scoreDensityValidity(points: readonly Point[], labels: readonly number[]): number | null {
  const clusters = membersByLabel(labels);
  if (clusters.length < 2) return null;
  const dimensions = points[0]!.length;
  const measured = clusters.map(members => {
    const distances = members.map(i => Float64Array.from(members, j => distance(points[i]!, points[j]!)));
    // Each point's all-points core distance: the inverse mean of its inverse distances to the rest.
    const core = Float64Array.from(distances, row => {
      let sum = 0;
      for (const gap of row) if (gap !== 0) sum += (1 / gap) ** dimensions;
      return sum / (members.length - 1);
    });
    if (core.reduce((total, value) => total + value, 0) === 0) core.fill(0);
    else core.forEach((value, at) => { core[at] = value ** (-1 / dimensions); });
    const reach = distances.map((row, i) => row.map((gap, j) => Math.max(gap, core[i]!, core[j]!)));
    return { members, core, ...sparseness(reach) };
  });

  let validity = 0;
  measured.forEach((cluster, at) => {
    let separation = Infinity;
    measured.forEach((other, to) => {
      if (to === at) return;
      for (const i of cluster.inner) {
        for (const j of other.inner) {
          const gap = Math.max(
            distance(points[cluster.members[i]!]!, points[other.members[j]!]!), cluster.core[i]!, other.core[j]!);
          separation = Math.min(separation, gap);
        }
      }
    });
    const index = (separation - cluster.widest) / Math.max(separation, cluster.widest);
    validity += (cluster.members.length / labels.length) * index;
  });
  return Number.isFinite(validity) ? validity : null;
}
