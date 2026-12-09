/** Match the publisher's floating-point sums, norms and centroid arithmetic. */

type FloatVector = ArrayLike<number>;

// CPython 3.12 sum() keeps a Neumaier correction and applies it once, at the end.
export function sumStoryFloats(length: number, valueAt: (index: number) => number): number {
  let total = 0;
  let correction = 0;
  for (let index = 0; index < length; index++) {
    const value = valueAt(index);
    const next = total + value;
    correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  return correction !== 0 && Number.isFinite(correction) ? total + correction : total;
}

export function storyDot(left: FloatVector, right: FloatVector): number {
  return sumStoryFloats(left.length, index => left[index]! * right[index]!);
}

export const storyNorm = (vector: FloatVector) => Math.sqrt(storyDot(vector, vector));

// The encoder returns FP32 coordinates; Python holds them, unit vectors and centroids as array("d").
export const unitStoryVector = (vector: FloatVector, norm: number) => Float64Array.from(vector, value => value / norm);
export const addStoryVectors = (left: Float64Array, right: Float64Array) =>
  left.map((value, index) => value + right[index]!);

export const clampStoryCosine = (cosine: number) => Math.max(-1, Math.min(1, cosine));
