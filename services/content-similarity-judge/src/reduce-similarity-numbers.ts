/** Sum floating readings without discarding smaller terms; preserve half-even counting. */
export function accurateSum(terms: Iterable<number>): number {
  const parts: number[] = [];
  for (let term of terms) {
    let kept = 0;
    for (let part of parts) {
      if (Math.abs(term) < Math.abs(part)) [term, part] = [part, term];
      const high = term + part, low = part - (high - term);
      if (low !== 0) parts[kept++] = low;
      term = high;
    }
    parts.length = kept;
    if (term !== 0) parts.push(term);
  }
  let high = parts.pop() ?? 0;
  while (parts.length) {
    const term = parts.pop()!, sum = high + term, low = term - (sum - high);
    high = sum;
    if (low !== 0) {
      // Resolve a halfway result toward the other error terms, not their rounded sum.
      const remaining = parts.at(-1) ?? 0;
      if ((low < 0 && remaining < 0) || (low > 0 && remaining > 0)) {
        const candidate = high + low * 2;
        if (candidate - high === low * 2) high = candidate;
      }
      break;
    }
  }
  return high;
}

export function countRounded(value: number): number {
  const floor = Math.floor(value);
  return value - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(value);
}
