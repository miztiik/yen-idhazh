/** Select one newest meaning-compatible verdict per pair before fitting either threshold. */
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { MergeFloorSupport } from "./declare-similarity-diagnostics";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import { compareText } from "./declare-similarity-preparation";
import { utcDaysBefore } from "./read-similarity-corpus";
import { maxEvidenceDays, type ReviewThresholdKnobs } from "./read-similarity-preparation-settings";

export function meaningOf(row: SimilarityPairRow) {
  const { judge_model, prompt_digest, grammar_digest, scorer_model, cosine_weight, judge_policy_version } = row;
  return { judge_model, prompt_digest, grammar_digest, scorer_model, cosine_weight, judge_policy_version };
}
export type MeaningStamp = ReturnType<typeof meaningOf>;
export function sameMeaning(a: MeaningStamp, b: MeaningStamp) {
  return a.judge_model === b.judge_model && a.prompt_digest === b.prompt_digest && a.grammar_digest === b.grammar_digest
    && a.scorer_model === b.scorer_model && a.cosine_weight === b.cosine_weight && a.judge_policy_version === b.judge_policy_version;
}
export function nightMeaning(rows: readonly SimilarityPairRow[]): MeaningStamp | null {
  if (rows.length === 0) return null;
  const stamp = meaningOf(rows[0]!);
  if (rows.some(row => !sameMeaning(meaningOf(row), stamp))) throw new Error("The night's rows carry multiple meaning stamps");
  return stamp;
}
export function attemptReadings(rows: readonly SimilarityPairRow[]) {
  const identities: [MeaningStamp, number | null][] = [];
  for (const row of rows) {
    if (row.judge_model === null) continue;
    const identity: [MeaningStamp, number | null] = [meaningOf(row), row.judge_temperature];
    if (!identities.some(([stamp, temp]) => temp === identity[1] && sameMeaning(stamp, identity[0]))) identities.push(identity);
  }
  return identities;
}
export const evidenceDays = (date: string, nights: number) => [...utcDaysBefore(date, nights - 1).reverse(), date];
export const lookbackDays = (date: string, nights: number) => utcDaysBefore(date, nights).reverse();
export const byDate = <T extends { date: string }>(a: T, b: T) => compareText(a.date, b.date);
export const byDateAndPair = (a: SimilarityPairRow, b: SimilarityPairRow) => byDate(a, b) || compareText(a.pair_key, b.pair_key);

export function newestPairs(rows: readonly SimilarityPairRow[]) {
  return [...new Map(rows.map(row => [row.pair_key, row])).values()];
}
export function currentPairs(rows: readonly SimilarityPairRow[], stamp: MeaningStamp | null) {
  return stamp === null ? [] : newestPairs(rows).filter(row => row.grammar_applied === true
    && row.verdict !== null && row.verdict === row.verdict_swapped
    && row.readings_agree && sameMeaning(meaningOf(row), stamp));
}

function evidenceNear(pairs: readonly SimilarityPairRow[], threshold: number, width: number) {
  const near = pairs.filter(
    row => !row.headline && row.decision_stratum !== "same_outlet_fold" && Math.abs(row.similarity_score - threshold) <= width,
  ).sort(byDateAndPair);
  return {
    scores: near.map(row => row.similarity_score), answers: near.map(row => Number(row.verdict === "YES")),
    nights: new Set(near.map(row => row.date)).size, first: near[0]?.date ?? null,
    keys: near.map(row => row.pair_key), temperatures: new Set(near.map(row => row.judge_temperature)),
  };
}
export type ThresholdEvidence = ReturnType<typeof evidenceNear>;
export function adaptiveEvidence(rows: readonly SimilarityPairRow[], date: string, threshold: number,
  rules: ReviewThresholdKnobs, stamp: MeaningStamp | null) {
  const max = maxEvidenceDays(rules);
  const days = evidenceDays(date, max);
  const usable = currentPairs(rows.filter(row => row.date >= days[0]! && row.date <= date).sort(byDate), stamp);
  if (usable.length === 0) return evidenceNear([], threshold, rules.near_threshold_width);
  for (let span = rules.window_nights; span <= max; span++) {
    const evidence = evidenceNear(usable.filter(row => row.date >= days[max - span]!), threshold, rules.near_threshold_width);
    if (evidence.scores.length >= rules.minimum_usable_pairs || span === max) return evidence;
  }
  throw new Error("Similarity evidence window has no allowed size");
}

export function mergeFloorSupport(window: readonly SimilarityPairRow[], exact: readonly SimilarityPairRow[] | null,
  date: string, floor: number, rules: ReviewThresholdKnobs) {
  if (exact === null || exact.length === 0) return null;
  const stamp = nightMeaning(exact);
  if (stamp === null || stamp.judge_model === null) return null;
  const evidence = adaptiveEvidence([...window.filter(row => row.date < date), ...exact], date, floor, rules, stamp);
  const usable_below = evidence.scores.filter(score => score < floor).length;
  const support = MergeFloorSupport.parse({
    width: rules.near_threshold_width, first_date: evidence.first, nights_used: evidence.nights,
    usable_below, usable_at_or_above: evidence.scores.length - usable_below,
  });
  return canonicalSimilarityJson({ ...support, width: jsonFloat(support.width) }, false);
}
