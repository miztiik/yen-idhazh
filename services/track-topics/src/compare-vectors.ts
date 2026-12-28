/** How close are two unit or raw vectors, and which member of a set sits closest to the rest? */
export function cosine(left: readonly number[], right: readonly number[]): number {
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!, b = right[i]!;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  return leftNorm === 0 || rightNorm === 0 ? 0 : dot / Math.sqrt(leftNorm * rightNorm);
}

export function meanVector(vectors: readonly (readonly number[])[]): number[] {
  const sum = new Array<number>(vectors[0]?.length ?? 0).fill(0);
  for (const vector of vectors) for (let i = 0; i < sum.length; i++) sum[i]! += vector[i]!;
  const norm = Math.sqrt(sum.reduce((total, value) => total + value * value, 0));
  return norm === 0 ? sum : sum.map(value => value / norm);
}

const unit = (vector: readonly number[]) => {
  const norm = Math.hypot(...vector);
  return norm === 0 ? [...vector] : vector.map(value => value / norm);
};

/** The plain mean of the vectors' directions: a direction's dot product with it is its mean cosine to them. */
export function meanDirection(vectors: readonly (readonly number[])[]): number[] {
  const units = vectors.map(unit);
  return (units[0] ?? []).map((_, i) => units.reduce((sum, vector) => sum + vector[i]!, 0) / units.length);
}

export function meanCosine(vector: readonly number[], direction: readonly number[]): number {
  return unit(vector).reduce((sum, value, i) => sum + value * direction[i]!, 0);
}

/** Members ordered by closeness to their mean; a member without a vector sorts last. */
export function orderByCentrality<T>(members: readonly T[], vectorOf: (member: T) => readonly number[] | null): T[] {
  const vectors = members.map(vectorOf).filter((vector): vector is readonly number[] => vector !== null);
  if (vectors.length === 0) return [...members];
  const centre = meanVector(vectors);
  return members
    .map(member => ({ member, score: vectorOf(member) === null ? -2 : cosine(vectorOf(member)!, centre) }))
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.member);
}
