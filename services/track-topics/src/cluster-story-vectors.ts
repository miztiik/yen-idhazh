/**
 * Which HDBSCAN cluster does each projected story fall in, and how strongly? Core distances count the
 * min_samples nearest other points, as the hdbscan package does; the spanning tree is exact (Prim's).
 */
export type HdbscanParams = {
  min_cluster_size: number;
  min_samples: number;
  cluster_selection_method: "eom" | "leaf";
};

export type Clustering = {
  /** -1 is noise; clusters are numbered from 0 in the order the condensed tree creates them. */
  labels: number[];
  probabilities: number[];
  /** The hdbscan package's quick stand-in for DBCV, read off the spanning tree. */
  relative_validity: number;
};

type Edges = { from: Int32Array; to: Int32Array; weight: Float64Array };
type Row = { parent: number; child: number; lambda: number; size: number };

export function clusterStoryVectors(points: readonly (readonly number[])[], params: HdbscanParams): Clustering {
  const count = points.length;
  if (count < 2) {
    return { labels: points.map(() => -1), probabilities: points.map(() => 0), relative_validity: 0 };
  }
  const dimensions = points[0]!.length;
  const flat = new Float64Array(count * dimensions);
  points.forEach((point, row) => flat.set(point, row * dimensions));
  const core = coreDistances(flat, dimensions, Math.max(1, Math.min(count - 1, params.min_samples)));
  const tree = spanningTree(flat, dimensions, core);
  const rows = condense(linkage(tree, count), count, params.min_cluster_size);
  const { labels, probabilities } = selectClusters(rows, count, params.cluster_selection_method);
  return { labels, probabilities, relative_validity: relativeValidity(tree, labels) };
}

function distance(flat: Float64Array, dimensions: number, a: number, b: number): number {
  let sum = 0;
  for (let k = 0, i = a * dimensions, j = b * dimensions; k < dimensions; k++) {
    const gap = flat[i + k]! - flat[j + k]!;
    sum += gap * gap;
  }
  return Math.sqrt(sum);
}

/** Each point's distance to its `samples`-th nearest other point. */
function coreDistances(flat: Float64Array, dimensions: number, samples: number): Float64Array {
  const count = flat.length / dimensions;
  const core = new Float64Array(count);
  const nearest = new Float64Array(samples);
  for (let a = 0; a < count; a++) {
    nearest.fill(Infinity);
    for (let b = 0; b < count; b++) {
      if (a === b) continue;
      const gap = distance(flat, dimensions, a, b);
      if (gap >= nearest[samples - 1]!) continue;
      let at = samples - 1;
      for (; at > 0 && nearest[at - 1]! > gap; at--) nearest[at] = nearest[at - 1]!;
      nearest[at] = gap;
    }
    core[a] = nearest[samples - 1]!;
  }
  return core;
}

/** The minimum spanning tree of mutual reachability, its edges sorted by weight. */
function spanningTree(flat: Float64Array, dimensions: number, core: Float64Array): Edges {
  const count = core.length;
  const inTree = new Uint8Array(count);
  const best = new Float64Array(count).fill(Infinity);
  const source = new Int32Array(count);
  const edges: [number, number, number][] = [];
  let current = 0;
  for (let step = 1; step < count; step++) {
    inTree[current] = 1;
    let next = -1;
    for (let other = 0; other < count; other++) {
      if (inTree[other]) continue;
      const reach = Math.max(core[current]!, core[other]!, distance(flat, dimensions, current, other));
      if (reach < best[other]!) {
        best[other] = reach;
        source[other] = current;
      }
      if (next < 0 || best[other]! < best[next]!) next = other;
    }
    edges.push([source[next]!, next, best[next]!]);
    current = next;
  }
  edges.sort((a, b) => a[2] - b[2]);
  return {
    from: Int32Array.from(edges, edge => edge[0]),
    to: Int32Array.from(edges, edge => edge[1]),
    weight: Float64Array.from(edges, edge => edge[2]),
  };
}

type Linkage = { left: Int32Array; right: Int32Array; distance: Float64Array; size: Int32Array };

/** The single-linkage dendrogram: merge i joins two nodes into node `count + i`. */
function linkage(tree: Edges, count: number): Linkage {
  const merges = count - 1;
  const parent = new Int32Array(2 * count - 1).fill(-1);
  const members = new Int32Array(2 * count - 1).fill(1);
  const find = (node: number) => {
    let root = node;
    while (parent[root]! !== -1) root = parent[root]!;
    while (parent[node]! !== -1 && parent[node]! !== root) {
      const up = parent[node]!;
      parent[node] = root;
      node = up;
    }
    return root;
  };
  const left = new Int32Array(merges), right = new Int32Array(merges);
  const size = new Int32Array(merges);
  for (let i = 0; i < merges; i++) {
    const a = find(tree.from[i]!), b = find(tree.to[i]!);
    left[i] = a;
    right[i] = b;
    size[i] = members[a]! + members[b]!;
    members[count + i] = size[i]!;
    parent[a] = parent[b] = count + i;
  }
  return { left, right, distance: tree.weight, size };
}

/** The condensed tree: a split counts only when both sides hold `smallest` points, else points fall out. */
function condense(links: Linkage, count: number, smallest: number): Row[] {
  const root = 2 * count - 2;
  const nodesBelow = (start: number) => {
    const nodes = [start];
    for (let at = 0; at < nodes.length; at++) {
      const node = nodes[at]!;
      if (node >= count) nodes.push(links.left[node - count]!, links.right[node - count]!);
    }
    return nodes;
  };
  const relabel = new Int32Array(root + 1);
  relabel[root] = count;
  let nextLabel = count + 1;
  const done = new Uint8Array(root + 1);
  const rows: Row[] = [];
  for (const node of nodesBelow(root)) {
    if (done[node] || node < count) continue;
    const at = node - count;
    const children = [links.left[at]!, links.right[at]!];
    const lambda = links.distance[at]! > 0 ? 1 / links.distance[at]! : Infinity;
    const sizes = children.map(child => child >= count ? links.size[child - count]! : 1);
    const large = sizes.map(size => size >= smallest);
    if (large[0] && large[1]) {
      children.forEach((child, side) => {
        relabel[child] = nextLabel++;
        rows.push({ parent: relabel[node]!, child: relabel[child]!, lambda, size: sizes[side]! });
      });
      continue;
    }
    children.forEach((child, side) => {
      // The larger side carries the cluster on; a side too small drops its points here.
      if (large[side]) {
        relabel[child] = relabel[node]!;
        return;
      }
      for (const below of nodesBelow(child)) {
        if (below < count) rows.push({ parent: relabel[node]!, child: below, lambda, size: 1 });
        done[below] = 1;
      }
    });
  }
  return rows;
}

function selectClusters(rows: readonly Row[], count: number, method: HdbscanParams["cluster_selection_method"]) {
  const last = rows.reduce((max, row) => Math.max(max, row.parent), count);
  const birth = new Map<number, number>([[count, 0]]);
  for (const row of rows) if (row.child >= count) birth.set(row.child, row.lambda);
  const stability = new Float64Array(last + 1);
  const death = new Float64Array(last + 1);
  const childClusters = new Map<number, number[]>();
  const above = new Int32Array(last + 1);
  for (const row of rows) {
    stability[row.parent]! += (row.lambda - birth.get(row.parent)!) * row.size;
    death[row.parent] = Math.max(death[row.parent]!, row.lambda);
    if (row.child < count) continue;
    above[row.child] = row.parent;
    const held = childClusters.get(row.parent);
    if (held === undefined) childClusters.set(row.parent, [row.child]);
    else held.push(row.child);
  }
  const descendants = (cluster: number) => {
    const found = [...childClusters.get(cluster) ?? []];
    for (let at = 0; at < found.length; at++) found.push(...childClusters.get(found[at]!) ?? []);
    return found;
  };

  const selected = new Uint8Array(last + 1);
  if (method === "eom") {
    // Ids grow down the tree, so counting down visits every cluster after its children; the root never counts.
    selected.fill(1, count + 1);
    for (let cluster = last; cluster > count; cluster--) {
      let below = 0;
      // The package adds the children up in single precision.
      for (const child of childClusters.get(cluster) ?? []) below = Math.fround(below + stability[child]!);
      if (below > stability[cluster]!) {
        selected[cluster] = 0;
        stability[cluster] = below;
      } else {
        for (const child of descendants(cluster)) selected[child] = 0;
      }
    }
  } else {
    for (const cluster of descendants(count)) if (!childClusters.has(cluster)) selected[cluster] = 1;
  }

  const rank = new Map<number, number>();
  for (let cluster = count + 1; cluster <= last; cluster++) if (selected[cluster]) rank.set(cluster, rank.size);
  const labels = new Array<number>(count).fill(-1);
  const probabilities = new Array<number>(count).fill(0);
  for (const row of rows) {
    if (row.child >= count) continue;
    let cluster = row.parent;
    while (cluster !== count && !selected[cluster]) cluster = above[cluster]!;
    if (cluster === count) continue;
    labels[row.child] = rank.get(cluster)!;
    const end = death[cluster]!;
    probabilities[row.child] = end === 0 || !Number.isFinite(row.lambda) ? 1 : Math.min(row.lambda, end) / end;
  }
  return { labels, probabilities };
}

function relativeValidity(tree: Edges, labels: readonly number[]): number {
  const clusters = labels.reduce((max, label) => Math.max(max, label + 1), 0);
  const size = new Array<number>(clusters).fill(0);
  for (const label of labels) if (label >= 0) size[label]!++;
  const sparseness = new Array<number>(clusters).fill(0);
  const separation = new Array<number>(clusters).fill(Infinity);
  let outlierSeparation = Infinity, longest = 0;
  tree.weight.forEach((weight, edge) => {
    const a = labels[tree.from[edge]!]!, b = labels[tree.to[edge]!]!;
    longest = Math.max(longest, weight);
    if ((a < 0) !== (b < 0)) outlierSeparation = Math.min(outlierSeparation, weight);
    if (a < 0 || b < 0) return;
    if (a === b) sparseness[a] = Math.max(sparseness[a]!, weight);
    else {
      separation[a] = Math.min(separation[a]!, weight);
      separation[b] = Math.min(separation[b]!, weight);
    }
  });
  const correction = 2 * (clusters > 1 ? longest : outlierSeparation === Infinity ? longest : outlierSeparation);
  return size.reduce((score, members, label) => {
    const apart = separation[label] === Infinity ? correction : separation[label]!;
    return score + (members / labels.length) * ((apart - sparseness[label]!) / Math.max(apart, sparseness[label]!));
  }, 0);
}
