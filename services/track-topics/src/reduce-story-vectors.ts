/** Which low-dimensional point does UMAP give each story vector, from exact cosine neighbours and a fixed seed? */
import { uniformFloat32 } from "pure-rand/distribution/uniformFloat32";
import { xoroshiro128plus } from "pure-rand/generator/xoroshiro128plus";
import { UMAP } from "umap-js";
import type { TrackTopicsSettings } from "./declare-topic-settings";

/** Rows of neighbour search, or layout epochs, between two turns of the event loop, so a stop or a timeout is heard. */
const ROWS_PER_TURN = 64;
const EPOCHS_PER_TURN = 10;

async function takeTurn(signal: AbortSignal): Promise<void> {
  await new Promise(resolve => setImmediate(resolve));
  signal.throwIfAborted();
}

export async function reduceStoryVectors(
  vectors: readonly (readonly number[])[], settings: TrackTopicsSettings["topics"]["umap"], signal: AbortSignal,
): Promise<number[][]> {
  // UMAP takes a point's neighbours from the others, so a tiny window takes all of them.
  const neighbors = Math.min(settings.n_neighbors, vectors.length - 1);
  if (neighbors < 2) return vectors.map(() => new Array<number>(settings.n_components).fill(0));
  const { indices, distances } = await findCosineNeighbors(vectors, neighbors, signal);
  const random = xoroshiro128plus(settings.random_state);
  const umap = new UMAP({
    nNeighbors: neighbors, nComponents: settings.n_components, minDist: settings.min_dist,
    // umap-learn's own epoch counts, which umap-js would otherwise cut for larger inputs.
    nEpochs: vectors.length <= 10_000 ? 500 : 200,
    random: () => uniformFloat32(random),
  });
  umap.setPrecomputedKNN(indices, distances);
  const epochs = umap.initializeFit(vectors as number[][]);
  stretchRandomStart(umap.getEmbedding());
  for (let epoch = 0; epoch < epochs; epoch++) {
    if (epoch % EPOCHS_PER_TURN === 0) await takeTurn(signal);
    umap.step();
  }
  return umap.getEmbedding().map(row => row.map(value => Number.isNaN(value) ? 0 : value));
}

/** Each axis of the start spans 0 to 10, as umap-learn stretches it; umap-js would leave -10 to 10. */
function stretchRandomStart(points: number[][]): void {
  for (let axis = 0; axis < points[0]!.length; axis++) {
    let low = Infinity, high = -Infinity;
    for (const point of points) {
      low = Math.min(low, point[axis]!);
      high = Math.max(high, point[axis]!);
    }
    for (const point of points) point[axis] = 10 * (point[axis]! - low) / (high - low || 1);
  }
}

/** Each vector's own row first, then its `neighbors - 1` closest others by cosine distance, ties by row. */
async function findCosineNeighbors(vectors: readonly (readonly number[])[], neighbors: number, signal: AbortSignal) {
  const count = vectors.length, width = vectors[0]!.length, held = neighbors - 1;
  const unit = new Float64Array(count * width);
  vectors.forEach((vector, row) => {
    const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
    for (let k = 0; k < width; k++) unit[row * width + k] = vector[k]! / length;
  });
  const nearest = new Int32Array(count * held);
  const gaps = new Float64Array(count * held).fill(Infinity);
  const offer = (row: number, other: number, gap: number) => {
    const start = row * held;
    if (gap >= gaps[start + held - 1]!) return;
    let at = start + held - 1;
    for (; at > start && gaps[at - 1]! > gap; at--) {
      gaps[at] = gaps[at - 1]!;
      nearest[at] = nearest[at - 1]!;
    }
    gaps[at] = gap;
    nearest[at] = other;
  };
  for (let a = 0; a < count; a++) {
    if (a % ROWS_PER_TURN === 0) await takeTurn(signal);
    const left = a * width;
    for (let b = a + 1; b < count; b++) {
      const right = b * width;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, k = 0;
      for (; k + 3 < width; k += 4) {
        s0 += unit[left + k]! * unit[right + k]!;
        s1 += unit[left + k + 1]! * unit[right + k + 1]!;
        s2 += unit[left + k + 2]! * unit[right + k + 2]!;
        s3 += unit[left + k + 3]! * unit[right + k + 3]!;
      }
      for (; k < width; k++) s0 += unit[left + k]! * unit[right + k]!;
      const gap = Math.max(0, 1 - (s0 + s1 + s2 + s3));
      offer(a, b, gap);
      offer(b, a, gap);
    }
  }
  const indices = vectors.map((_, row) => [row, ...nearest.subarray(row * held, (row + 1) * held)]);
  const distances = vectors.map((_, row) => [0, ...gaps.subarray(row * held, (row + 1) * held)]);
  return { indices, distances };
}
