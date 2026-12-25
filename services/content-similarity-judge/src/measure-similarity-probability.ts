/** Compare one comparable prior fit against this attempt's new pairs, not its own training set. */
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { JudgeProbabilityEvidence, readDiagnostic, UpperFitEvidence } from "./declare-similarity-diagnostics";
import { UpperFitMeaning, compareInvocations } from "./declare-similarity-history";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import { bisectRight } from "./declare-similarity-preparation";
import type { SimilarityThresholdRow } from "./declare-similarity-threshold-row";
import { probabilityAt } from "./fit-threshold-curve";
import { accurateSum } from "./reduce-similarity-numbers";
import { attemptReadings, byDate, lookbackDays, sameMeaning, type MeaningStamp, type ThresholdEvidence } from "./select-threshold-evidence";
import { shaText } from "./similarity-digests";
import type { z } from "zod";

type Fit = z.infer<typeof UpperFitEvidence>;
const jsonFit = (fit: Fit) => ({
  ...fit, meaning_stamp: { ...fit.meaning_stamp, cosine_weight: jsonFloat(fit.meaning_stamp.cosine_weight) },
  judge_temperature: jsonFloat(fit.judge_temperature), low: jsonFloat(fit.low), high: jsonFloat(fit.high),
});

export function upperFitText(evidence: ThresholdEvidence, stamp: MeaningStamp | null, fitted: boolean,
  limit: number, date: string, runId: string) {
  const [temperature] = evidence.temperatures;
  let reason = !fitted ? "no_curve" : evidence.scores.length > limit ? "fit_pair_limit"
    : evidence.keys.length !== evidence.scores.length ? "inexact_membership"
    : evidence.temperatures.size > 1 ? "mixed_temperature"
    : stamp === null || temperature == null ? "missing_reading_identity" : null;
  if (reason === null) {
    const fit = UpperFitEvidence.safeParse({
      meaning_stamp: stamp, judge_temperature: temperature, pair_keys: [...evidence.keys].sort(),
      low: Math.min(...evidence.scores), high: Math.max(...evidence.scores),
      yes: evidence.answers.reduce((a, b) => a + b, 0),
    });
    if (fit.success) return canonicalSimilarityJson(jsonFit(fit.data), false);
    reason = "invalid_fit_evidence";
  }
  process.stdout.write(`${recordEventLine({ stage: "review-thresholds", date, run_id: runId, upper_fit_evidence: reason })}\n`);
  return null;
}

function referenceFit(history: readonly SimilarityThresholdRow[], stamp: UpperFitMeaning, temperature: number,
  date: string, runId: string, within: number) {
  const first = lookbackDays(date, within)[0]!;
  const key = (date: string, run_id: string) => ({ date, run_id, attempt: 1 });
  const earlier = history.filter(row => first <= row.date && row.date < date && row.upper_fit_evidence !== null)
    .sort((left, right) => byDate(right, left) || compareInvocations(key(right.date, right.run_id), key(left.date, left.run_id)));
  for (const row of earlier) {
    if (compareInvocations(key(row.date, row.run_id), key(date, runId)) >= 0
      || row.upper_curve_intercept === null || row.upper_curve_steepness === null) continue;
    const fit = readDiagnostic(row.upper_fit_evidence!, UpperFitEvidence);
    if (sameMeaning(fit.meaning_stamp, stamp) && fit.judge_temperature === temperature) {
      return { row, fit, curve: { intercept: row.upper_curve_intercept, steepness: row.upper_curve_steepness } };
    }
  }
  return null;
}

export function probabilityColumns(filed: readonly SimilarityPairRow[] | null, history: readonly SimilarityThresholdRow[],
  date: string, runId: string, within: number, bins: number) {
  const noFit = { judge_probability_status: "no_reference_fit" };
  const rows = filed ?? [];
  if (rows.some(row => row.date !== date || row.run_id !== runId)) return noFit;
  const readings = attemptReadings(rows);
  if (readings.length !== 1) return noFit;
  const [identity, temperature] = readings[0]!;
  if (temperature === null) return noFit;
  const stamp = UpperFitMeaning.safeParse(identity);
  if (!stamp.success) return noFit;
  const found = referenceFit(history, stamp.data, temperature, date, runId, within);
  if (found === null) return noFit;
  const { row, fit, curve } = found, training = new Set(fit.pair_keys);
  const predictions = rows.filter(pair => pair.readings_agree && fit.low <= pair.similarity_score
    && pair.similarity_score <= fit.high && !training.has(pair.pair_key))
    .map(pair => ({ p: probabilityAt(curve, pair.similarity_score), yes: Number(pair.verdict === "YES") }));
  const pairs = predictions.length;
  const fit_sha256 = shaText(canonicalSimilarityJson({
    upper_fit_evidence: jsonFit(fit), upper_curve_intercept: jsonFloat(curve.intercept), upper_curve_steepness: jsonFloat(curve.steepness),
  }, false));
  const judge_probability_evidence = canonicalSimilarityJson(JudgeProbabilityEvidence.parse({
    source_date: row.date, source_run_id: row.run_id, fit_sha256, pairs, yes: predictions.reduce((sum, one) => sum + one.yes, 0), bins,
  }), false);
  if (!pairs) return { judge_probability_evidence, judge_probability_status: "no_eligible_pairs" };
  const baseline = fit.yes / fit.pair_keys.length;
  const edges = Array.from({ length: bins - 1 }, (_, i) => (i + 1) / bins);
  const binned = Array.from({ length: bins }, () => [] as typeof predictions);
  for (const prediction of predictions) binned[bisectRight(edges, prediction.p)]!.push(prediction);
  return { judge_probability_evidence, judge_probability_status: "measured",
    judge_probability_brier_score: accurateSum(predictions.map(({ p, yes }) => (p - yes) ** 2)) / pairs,
    judge_probability_baseline_brier_score: accurateSum(predictions.map(({ yes }) => (baseline - yes) ** 2)) / pairs,
    judge_probability_ece: accurateSum(binned.map(bin =>
      Math.abs(accurateSum(bin.map(one => one.p)) - bin.reduce((sum, one) => sum + one.yes, 0)))) / pairs };
}
