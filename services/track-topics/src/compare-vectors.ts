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
