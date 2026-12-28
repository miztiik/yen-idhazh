/** How are the RAGAS measures of one answer computed from its verdicts and similarities? */

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Supported claims over all claims; null when the answer claims nothing. */
export function faithfulness(supported: number, claims: number): number | null {
  return claims > 0 ? supported / claims : null;
}

/** RAGAS context precision: the mean of precision@k over the ranks holding a useful story; 0 when none does. */
export function contextPrecision(useful: readonly boolean[]): number {
  let found = 0;
  const precisions = useful.flatMap((one, at) => (one ? [++found / (at + 1)] : []));
  return precisions.length > 0 ? mean(precisions) : 0;
}

/** Needed stories read, over needed stories; null when none is needed. */
export function contextRecall(read: readonly string[], needed: readonly string[]): number | null {
  return needed.length > 0 ? needed.filter(id => read.includes(id)).length / needed.length : null;
}

/** RAGAS answer relevancy: 0 for an evasive answer, else how close questions written from it are. */
export function answerRelevancy(similarities: readonly number[], evasive: boolean): number | null {
  if (evasive) return 0;
  return similarities.length > 0 ? Math.max(0, mean(similarities)) : null;
}

/** RAGAS answer correctness: 0.75 x the fact F1 against a reference + 0.25 x the similarity to it. */
export function answerCorrectness(
  { tp, fp, fn }: { tp: number; fp: number; fn: number }, similarity: number,
): number {
  const f1 = tp > 0 ? tp / (tp + 0.5 * (fp + fn)) : 0;
  return 0.75 * f1 + 0.25 * Math.max(0, similarity);
}

export const harmonicMean = (a: number, b: number) => (a + b > 0 ? (2 * a * b) / (a + b) : 0);
