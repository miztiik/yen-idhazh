/** What share of a sentence's words does each text hold, rarer words counting more? */
export function shareWords(texts: readonly ReadonlySet<string>[]): (words: ReadonlySet<string>) => number[] {
  const weightOf = (stem: string) => Math.log(1 + texts.length / (1 + texts.filter(held => held.has(stem)).length));
  return words => {
    const weighted = [...words].map(stem => [stem, weightOf(stem)] as const);
    const total = weighted.reduce((sum, [, weight]) => sum + weight, 0);
    return texts.map(held => (total === 0 ? 0
      : weighted.reduce((sum, [stem, weight]) => sum + (held.has(stem) ? weight : 0), 0) / total));
  };
}
