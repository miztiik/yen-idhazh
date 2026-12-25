/** Guard the draw's references and build the learned threshold decisions from settled fit evidence. */
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { decideThresholdMove } from "./decide-threshold-move";
import { RECOMPUTED_TOLERANCE, type SimilarityPairRow } from "./declare-similarity-pair-row";
import type { DrawSampling } from "./declare-similarity-preparation";
import type { SimilarityRunnerRow } from "./declare-similarity-runner-row";
import {
  prefixBound, SimilarityThresholdRowSchema, THRESHOLD_ROW_VERSION, thresholdBound, type SimilarityThresholdRow, type ThresholdSide,
} from "./declare-similarity-threshold-row";
import { fitThresholdCurve, scoreAt, thresholdPull } from "./fit-threshold-curve";
import { upperFitText } from "./measure-similarity-probability";
import { GRID_NOISE, type ReviewJudgeKnobs } from "./read-similarity-preparation-settings";
import { runnerColumns } from "./reduce-similarity-night";
import { adaptiveEvidence, byDate, lookbackDays, newestPairs, nightMeaning } from "./select-threshold-evidence";

export function buildSimilarityThresholdRow(input: {
  date: string; runId: string; window: readonly SimilarityPairRow[]; history: readonly SimilarityThresholdRow[];
  draw: readonly SimilarityPairRow[]; readings: readonly SimilarityRunnerRow[]; shards: number;
  config: ReviewJudgeKnobs; versions: string; sampling?: DrawSampling;
}): SimilarityThresholdRow | null {
  const { date, runId, window, history, draw, config, sampling } = input;
  const tonight = newestPairs(window.filter(row => row.date === date && row.run_id === runId));
  if (tonight.length === 0 && draw.length === 0) return null;
  const stamp = nightMeaning(tonight);
  const readingHistory = stamp === null ? [] : [...new Map(history.map(row => [row.date, row])).values()].filter(row =>
    row.judge_model === stamp.judge_model && row.judge_policy_version === stamp.judge_policy_version);
  const { thresholds: rules } = config;
  const beforeDays = lookbackDays(date, config.draw.thresholds_lookback_days);
  const followed = history.filter(row => row.date >= beforeDays[0]! && row.date < date).sort(byDate).at(-1);
  const lower = followed?.lower_threshold_after ?? rules.lower_start, upper = followed?.upper_threshold_after ?? rules.upper_start;
  let nearestUpper = upper;
  if (sampling === undefined) {
    const cited = new Set((tonight.length ? tonight : draw)
      .map(row => JSON.stringify([row.lower_threshold_in_force, row.upper_threshold_in_force])));
    if (cited.size > 1) throw new Error("The night's rows name different pairs of thresholds");
    for (const text of cited) {
      const [low, high] = JSON.parse(text) as [number, number];
      if (Math.abs(low - lower) > RECOMPUTED_TOLERANCE || Math.abs(high - upper) > RECOMPUTED_TOLERANCE) {
        throw new Error("The legacy draw's thresholds differ from the history read by settlement");
      }
    }
  } else {
    const noise = sampling.lower_threshold - lower;
    if (sampling.lower_threshold !== lower
      && !(sampling.lower_threshold === sampling.lower_anchor && 0 < noise && noise <= GRID_NOISE * sampling.half_width)) {
      throw new Error("The prepared lower threshold differs from the history read by settlement");
    }
    nearestUpper = Math.min(upper, sampling.merge_floor);
  }

  function one(side: ThresholdSide, before: number, nearestOther: number) {
    const evidence = adaptiveEvidence(window, date, before, rules, stamp);
    const share = rules[`${side}_share_level`], pull = thresholdPull(readingHistory, side, date, rules);
    const fit = fitThresholdCurve(evidence.scores, evidence.answers, pull, rules.pull_spread);
    const estimate = fit === null ? null : scoreAt(fit, share), curve = estimate === null ? null : fit;
    if (estimate === null && evidence.scores.length) process.stdout.write(`${recordEventLine({
      stage: "review-thresholds", date, side, usable: evidence.scores.length,
      reason: new Set(evidence.answers).size === 1 ? "answers_alike" : "fit_did_not_settle",
    })}\n`);
    const previous = followed !== undefined && readingHistory.includes(followed)
      && followed.date === beforeDays.at(-1) ? thresholdBound(followed, side) : null;
    return {
      evidence,
      columns: {
        threshold_before: before, share_level: share, nights_used: evidence.nights, usable_pairs_used: evidence.scores.length,
        window_first_date: evidence.first, curve_intercept: curve?.intercept ?? null, curve_steepness: curve?.steepness ?? null,
        pull_centre: pull,
        ...decideThresholdMove(side, before, estimate, evidence.scores.length, previous, nearestOther, rules),
      },
    };
  }
  const low = one("lower", lower, nearestUpper);
  const high = one("upper", upper, low.columns.threshold_after);
  const first = stamp ?? draw[0]!;
  if (stamp === null && draw.some(row => row.scorer_model !== first.scorer_model || row.cosine_weight !== first.cosine_weight)) {
    throw new Error("The draw's rows name multiple scoring recipes");
  }
  return SimilarityThresholdRowSchema.parse({
    version: THRESHOLD_ROW_VERSION, date, run_id: runId, scorer_model: first.scorer_model, cosine_weight: first.cosine_weight,
    judge_model: stamp?.judge_model ?? null, judge_policy_version: stamp?.judge_policy_version ?? null, config_versions: input.versions,
    ...prefixBound("lower", low.columns), ...prefixBound("upper", high.columns),
    upper_fit_evidence: upperFitText(high.evidence, stamp, high.columns.curve_intercept !== null, config.diagnostics.fit_pair_limit, date, runId),
    ...runnerColumns(input.readings, input.shards),
  });
}
