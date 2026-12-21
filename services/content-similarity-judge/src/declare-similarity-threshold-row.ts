/** What does the nightly threshold row persist, and how do older rows remain readable? */
import { SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  CanaryAnswers, CanaryExpectations, DecisionStrataOutcomes, DiagnosticText, DriftStatus, JudgeProbabilityEvidence,
  MergeFloorSupport, ProbabilityStatus, readDiagnostic, returnedFromSlice, SampleStatus, ScoreDriftBaseline, SliceOutcomes, UpperFitEvidence,
} from "./declare-similarity-diagnostics";
import { JudgeFeedback, evidenceThrough } from "./declare-similarity-history";
import { ConfigVersionsText, Count, Nonnegative, numericallyEqual, RECOMPUTED_TOLERANCE, RowIdentity, Share } from "./declare-similarity-pair-row";
import { DrawSamplingSchema, Score, ScorePoolHistogram, UtcDay, sameAttempt, type DrawAttempt } from "./declare-similarity-preparation";
import { CanaryReasonsText, canaryReasonsMatchAnswers } from "./declare-similarity-reasons";

export type ThresholdSide = "lower" | "upper";
export const MoveLimit = z.enum(["none", "widening_step", "narrowing_step", "far_gap_step", "lowest_allowed", "highest_allowed", "smallest_gap"]);
export const HoldReason = z.enum(["none", "not_enough_evidence", "fit_failed", "within_ignore_range", "waiting_for_second_night"]);
const BoundFields = z.object({
  threshold_before: Score, share_level: Share.gt(0).lt(1),
  nights_used: Count, usable_pairs_used: Count, window_first_date: UtcDay.nullable().default(null),
  curve_intercept: z.number().nullable().default(null), curve_steepness: z.number().positive().nullable().default(null),
  pull_centre: z.number(), pull_spread: z.number().positive().nullable().default(null),
  estimate: z.number().nullable().default(null), gap: z.number().nullable().default(null),
  nights_beyond_ignore_range: Count, move: z.number().nullable().default(null), move_limited_by: MoveLimit, held_because: HoldReason,
  threshold_after: Score,
});
export type ThresholdBound = z.infer<typeof BoundFields>;
type Prefixed<K extends string, T> = { [P in keyof T as `${K}_${P & string}`]: T[P] };
export function prefixBound<K extends ThresholdSide, T extends Record<string, unknown>>(side: K, record: T): Prefixed<K, T> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [`${side}_${key}`, value])) as Prefixed<K, T>;
}

export const THRESHOLD_ROW_VERSION = "2026-12-21";
const ThresholdFields = z.strictObject({
  ...RowIdentity,
  version: UtcDay.refine(day => day <= THRESHOLD_ROW_VERSION),
  scorer_model: SlugSchema,
  cosine_weight: Share,
  judge_model: SlugSchema.nullable().default(null),
  judge_policy_version: UtcDay.nullable().default(null),
  config_versions: ConfigVersionsText,
  ...prefixBound("lower", BoundFields.shape),
  ...prefixBound("upper", BoundFields.shape),
  above_upper_pairs_available: Count.nullable().default(null), above_upper_pairs_usable: Count.nullable().default(null),
  above_upper_same_story_estimated: Nonnegative.nullable().default(null),
  below_lower_pairs_available: Count.nullable().default(null), below_lower_pairs_usable: Count.nullable().default(null),
  below_lower_different_story_estimated: Nonnegative.nullable().default(null),
  runners_expected: Count, runners_reported: Count,
  pairs_dealt: Count, pairs_valid: Count, pairs_agreed: Count, pairs_unreadable: Count,
  pairs_refused: Count, pairs_abandoned: Count, pairs_timed_out: Count.nullable().default(null),
  disagreement_rate: Share.nullable().default(null), unclear_rate: Share.nullable().default(null),
  decode_seconds_total: Nonnegative.nullable().default(null),
  decode_seconds_slowest_runner: Nonnegative.nullable().default(null),
  canary_answers: DiagnosticText(CanaryAnswers).nullable().default(null),
  canary_reasons: CanaryReasonsText.nullable().default(null),
  pairs_drawn: Count.nullable().default(null), pairs_returned: Count.nullable().default(null),
  sample_status: SampleStatus.nullable().default(null),
  slice_outcomes: DiagnosticText(SliceOutcomes).nullable().default(null),
  draw_sampling: DiagnosticText(DrawSamplingSchema).nullable().default(null),
  merge_floor_support: DiagnosticText(MergeFloorSupport).nullable().default(null),
  judge_feedback: DiagnosticText(JudgeFeedback).nullable().default(null),
  evaluated_cutoff: Score.nullable().default(null),
  sample_tp: Count.nullable().default(null), sample_fp: Count.nullable().default(null),
  sample_fn: Count.nullable().default(null), sample_tn: Count.nullable().default(null),
  sample_precision: Share.nullable().default(null), sample_recall: Share.nullable().default(null),
  upper_cutoff_false_match_share: Share.nullable().default(null),
  upper_cutoff_sample_size: Count.nullable().default(null),
  upper_cutoff_brier_score: Share.nullable().default(null),
  cutoff_brier_score: Share.nullable().default(null),
  sample_f0_5: Share.nullable().default(null),
  sample_average_precision: Share.nullable().default(null),
  sample_precision_at_recall_90: Share.nullable().default(null),
  sample_recall_90_cutoff: Score.nullable().default(null),
  sample_recall_at_recall_90_cutoff: Share.nullable().default(null),
  score_pool_histogram: DiagnosticText(ScorePoolHistogram).nullable().default(null),
  score_drift_baseline: DiagnosticText(ScoreDriftBaseline).nullable().default(null),
  score_drift_status: DriftStatus.nullable().default(null),
  score_psi: Nonnegative.nullable().default(null),
  score_wasserstein_distance: Nonnegative.max(2).nullable().default(null),
  score_ks_distance: Share.nullable().default(null),
  upper_fit_evidence: DiagnosticText(UpperFitEvidence).nullable().default(null),
  judge_probability_evidence: DiagnosticText(JudgeProbabilityEvidence).nullable().default(null),
  judge_probability_status: ProbabilityStatus.nullable().default(null),
  judge_probability_brier_score: Share.nullable().default(null),
  judge_probability_baseline_brier_score: Share.nullable().default(null),
  judge_probability_ece: Share.nullable().default(null),
  canary_expectations: DiagnosticText(CanaryExpectations).nullable().default(null),
  canary_kappa: Score.nullable().default(null),
  canary_kappa_pairs: Count.nullable().default(null),
  decision_strata_outcomes: DiagnosticText(DecisionStrataOutcomes).nullable().default(null),
  estimated_false_merge_rate: Share.nullable().default(null),
  estimated_missed_merge_rate: Share.nullable().default(null),
});
export type SimilarityThresholdRow = z.infer<typeof ThresholdFields>;
export const SimilarityThresholdRowSchema = ThresholdFields.refine(row => {
  return row.lower_threshold_before < row.upper_threshold_before && row.lower_threshold_after < row.upper_threshold_after
    && row.lower_share_level < row.upper_share_level && coherentBound(thresholdBound(row, "lower"))
    && coherentBound(thresholdBound(row, "upper"))
    && endTotals(row.above_upper_pairs_available, row.above_upper_pairs_usable, row.above_upper_same_story_estimated)
    && endTotals(row.below_lower_pairs_available, row.below_lower_pairs_usable, row.below_lower_different_story_estimated)
    && row.pairs_dealt === row.pairs_valid + row.pairs_refused + row.pairs_unreadable + row.pairs_abandoned
    && (row.pairs_timed_out ?? 0) <= row.pairs_abandoned && row.pairs_agreed <= row.pairs_valid
    && row.runners_reported <= row.runners_expected && (row.unclear_rate === null) === (row.pairs_agreed === 0)
    && (row.pairs_valid === 0 ? row.disagreement_rate === null : row.disagreement_rate !== null
      && numericallyEqual(row.disagreement_rate, (row.pairs_valid - row.pairs_agreed) / row.pairs_valid))
    && (row.decision_strata_outcomes !== null
      || (row.estimated_false_merge_rate === null && row.estimated_missed_merge_rate === null))
    && sampleMatches(row) && driftMatches(row) && calibrationMatches(row) && canariesMatch(row);
}, "Threshold decisions and diagnostic evidence must agree with their stored inputs")
  .refine(row => canaryReasonsMatchAnswers(row.canary_reasons, row.canary_answers),
    "Canary reasons need matching NO or UNCLEAR readings").meta({
    $id: "story-similarity-threshold-history-row.schema.json", version: THRESHOLD_ROW_VERSION,
    changelog: [{ version: THRESHOLD_ROW_VERSION, change: "Accept nullable canary reasons and retired diagnostics; retain value checks." }],
  });
export const SimilarityThresholdRowContract = { schemaVersion: THRESHOLD_ROW_VERSION, schema: SimilarityThresholdRowSchema };

export function thresholdBound(row: SimilarityThresholdRow, side: ThresholdSide): ThresholdBound {
  return Object.fromEntries(Object.keys(BoundFields.shape).map(key =>
    [key, row[`${side}_${key}` as `${ThresholdSide}_${keyof ThresholdBound}`]])) as ThresholdBound;
}
function coherentBound(bound: ThresholdBound) {
  const { threshold_before: before, threshold_after: after, move, move_limited_by: limit, held_because: held } = bound;
  const effectiveMove = move ?? after - before;
  const present = [bound.curve_intercept, bound.curve_steepness, bound.estimate, bound.gap].filter(cell => cell !== null).length;
  return (move === null || numericallyEqual(move, after - before))
    && (held === "none" ? effectiveMove !== 0 || limit !== "none" : effectiveMove === 0 && before === after && limit === "none")
    && (present === 0 || present === 4 && numericallyEqual(bound.gap!, bound.estimate! - before))
    && (held !== "fit_failed" || present === 0)
    && (held === "not_enough_evidence" || held === "fit_failed" || present === 4)
    && (bound.window_first_date === null) === (bound.nights_used === 0 && bound.usable_pairs_used === 0)
    && (!(present === 0 || held === "within_ignore_range") || bound.nights_beyond_ignore_range === 0)
    && (!(held === "none" || held === "waiting_for_second_night") || bound.nights_beyond_ignore_range >= 1);
}
function endTotals(available: number | null, usable: number | null, estimated: number | null) {
  if (available === null && usable === null && estimated === null) return true;
  if (available === null || usable === null) return false;
  return usable <= available && (estimated === null) === (usable === 0)
    && (estimated === null || estimated <= available + RECOMPUTED_TOLERANCE);
}
function sampleMatches(row: SimilarityThresholdRow) {
  const draw = row.draw_sampling === null ? null : readDiagnostic(row.draw_sampling, DrawSamplingSchema);
  if (draw !== null && (draw.date !== row.date || draw.run_id !== row.run_id || (row.pairs_drawn ?? 0) > draw.pair_budget)) return false;
  if (row.merge_floor_support !== null) {
    if (draw === null) return false;
    const support = readDiagnostic(row.merge_floor_support, MergeFloorSupport);
    if (support.first_date !== null && support.nights_used > 1
      + (Date.parse(row.date) - Date.parse(support.first_date)) / (24 * 60 * 60 * 1000)) return false;
  }
  const { sample_tp: tp, sample_fp: fp, sample_fn: fn, sample_tn: tn, upper_cutoff_sample_size: upperSize } = row;
  const atRecall90 = [row.sample_precision_at_recall_90, row.sample_recall_90_cutoff, row.sample_recall_at_recall_90_cutoff];
  if (row.sample_status !== "measured") return (row.pairs_drawn === null || row.sample_status !== null)
    && [row.pairs_returned, row.slice_outcomes, row.evaluated_cutoff, tp, fp, fn, tn, row.sample_precision,
      row.sample_recall, row.upper_cutoff_false_match_share, upperSize, row.upper_cutoff_brier_score,
      row.cutoff_brier_score, row.sample_f0_5, row.sample_average_precision, ...atRecall90].every(cell => cell === null);
  if (row.pairs_drawn === null || row.pairs_returned === null || row.slice_outcomes === null
    || row.evaluated_cutoff === null || tp === null || fp === null || fn === null || tn === null) return false;
  const { slices } = readDiagnostic(row.slice_outcomes, SliceOutcomes);
  const total = (count: (part: (typeof slices)[number]) => number) => slices.reduce((sum, part) => sum + count(part), 0);
  return row.pairs_returned <= row.pairs_drawn && row.pairs_drawn === total(part => part.drawn)
    && row.pairs_returned === total(returnedFromSlice) && tp + fn === total(part => part.yes) && fp + tn === total(part => part.no)
    && (draw === null || slices.every(part => draw.slices.some(s => s.bucket === part.bucket && s.low === part.low && s.high === part.high)))
    && (atRecall90.every(cell => cell === null) || atRecall90.every(cell => cell !== null))
    && (upperSize === null || upperSize <= tp + fp + fn + tn)
    && (Boolean(tp + fp) || row.sample_precision === null)
    && (Boolean(tp + fn) || [row.sample_recall, row.sample_average_precision, ...atRecall90].every(cell => cell === null))
    && (Boolean(tp + fp + fn) || row.sample_f0_5 === null)
    && (Boolean(tp + fp + fn + tn) || row.cutoff_brier_score === null && row.upper_cutoff_brier_score === null)
    && (Boolean(upperSize) || row.upper_cutoff_false_match_share === null);
}
function driftMatches(row: SimilarityThresholdRow) {
  const status = row.score_drift_status, measured = status === "measured";
  if ([row.score_psi, row.score_wasserstein_distance, row.score_ks_distance].some(one => (one !== null) !== measured)) return false;
  if (status === null || status === "no_histogram") return row.score_pool_histogram === null && row.score_drift_baseline === null;
  if (row.score_pool_histogram === null) return false;
  const pool = readDiagnostic(row.score_pool_histogram, ScorePoolHistogram);
  if ((status === "empty_pool") !== !pool.counts.some(Boolean)) return false;
  if (row.score_drift_baseline === null) return status === "empty_pool";
  const baseline = readDiagnostic(row.score_drift_baseline, ScoreDriftBaseline);
  const ready = baseline.sources.length === baseline.required_days;
  return baseline.sources.every(source => source.date < row.date) && baseline.share_floor < 1 / pool.counts.length
    && (status !== "measured" || ready) && (status !== "insufficient_baseline" || !ready);
}
function calibrationMatches(row: SimilarityThresholdRow) {
  if (row.upper_fit_evidence !== null && (row.upper_curve_intercept === null
    || readDiagnostic(row.upper_fit_evidence, UpperFitEvidence).pair_keys.length !== row.upper_usable_pairs_used)) return false;
  const measured = row.judge_probability_status === "measured";
  if ([row.judge_probability_brier_score, row.judge_probability_baseline_brier_score, row.judge_probability_ece]
    .some(score => (score !== null) !== measured)) return false;
  const hasSource = measured || row.judge_probability_status === "no_eligible_pairs";
  if (row.judge_probability_evidence === null) return !hasSource;
  const source = readDiagnostic(row.judge_probability_evidence, JudgeProbabilityEvidence);
  return hasSource && source.source_date < row.date && source.source_run_id !== row.run_id && (source.pairs > 0) === measured;
}
function canariesMatch(row: SimilarityThresholdRow) {
  const answers = row.canary_answers === null ? {} : readDiagnostic(row.canary_answers, CanaryAnswers);
  if (Object.values(answers).some(answer => answer[5] >= row.runners_expected)) return false;
  if (row.canary_expectations === null) return row.canary_kappa_pairs === null && row.canary_kappa === null;
  const expected = readDiagnostic(row.canary_expectations, CanaryExpectations);
  const agreed = Object.keys(expected).flatMap(key => {
    const answer = answers[key];
    return answer && answer[0] !== null && answer[0] === answer[1] ? [answer[0]] : [];
  });
  return row.canary_kappa_pairs === agreed.length && (row.canary_kappa === null
    || agreed.length === Object.keys(expected).length && new Set([...agreed, ...Object.values(expected)]).size > 1);
}

/** Invalid old feedback is the only optional cell readers ignore rather than losing the whole row. */
export function readStoredThreshold(value: Record<string, unknown>, key: DrawAttempt) {
  let raw = value;
  if (value.judge_feedback != null) {
    try {
      if (typeof value.judge_feedback !== "string" || !evidenceThrough(readDiagnostic(value.judge_feedback, JudgeFeedback), key)) {
        throw new Error("feedback names future evidence");
      }
    } catch {
      console.warn(JSON.stringify({ stage: "review-thresholds", reason: "invalid_stored_judge_feedback", ...key }));
      raw = { ...value, judge_feedback: null };
    }
  }
  const row = SimilarityThresholdRowSchema.parse(raw);
  if (row.date !== key.date || row.run_id !== key.run_id
    || row.draw_sampling !== null && !sameAttempt(readDiagnostic(row.draw_sampling, DrawSamplingSchema), key)) {
    throw new Error("Threshold history does not match its stored date, run and attempt");
  }
  return row;
}
