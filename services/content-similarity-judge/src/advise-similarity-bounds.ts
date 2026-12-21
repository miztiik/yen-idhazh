/** Discover robust score advice, then corroborate its frozen slices on fresh articles. */
import { adviceGrid, decimalAdd, drawableAdvice, gapDirection, type Interval } from "./cut-advice-intervals";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import type { ThresholdSide } from "./declare-similarity-threshold-row";
import { fitThresholdCurve, scoreAt } from "./fit-threshold-curve";
import type { ReviewJudgeKnobs } from "./read-similarity-preparation-settings";
import {
  articleKeys, linkedGroups, sameReading, selectAdviceWindow, type AdviceInputs, type AdviceReview, type Reading,
} from "./select-advice-evidence";
import { evidenceDays } from "./select-threshold-evidence";

export type BoundAdvice = {
  side: ThresholdSide;
  reference: number;
  target: number;
  status: "hold" | "checking" | "recommend";
  reason: string | null;
  window: number | null;
  gap: Interval | null;
  candidate: number | null;
  supportedDates: readonly string[];
};
export type FrozenAdvice = {
  advice: BoundAdvice; intervals: readonly Interval[]; expected: "YES" | "NO"; reading: Reading; used: ReadonlySet<string>;
};
export type BoundDecision = { advice: BoundAdvice; frozen?: FrozenAdvice };

export function boundAt(side: ThresholdSide, review: AdviceReview, config: ReviewJudgeKnobs): BoundAdvice {
  return {
    side, reference: review[side], target: config.thresholds[`${side}_share_level`],
    status: "hold", reason: null, window: null, gap: null, candidate: null, supportedDates: [],
  };
}
function crossing(rows: readonly SimilarityPairRow[], target: number, centre: number, spread: number) {
  const scores = rows.map(row => row.similarity_score), answers = rows.map(row => Number(row.verdict === "YES"));
  if (!answers.some(Boolean) || answers.every(Boolean)) return { reason: "both_verdicts_required", value: null };
  const curve = fitThresholdCurve(scores, answers, centre, spread);
  const value = curve === null ? null : scoreAt(curve, target);
  if (value === null) return { reason: "fit_failed", value };
  const bracketed = scores.some((score, i) => score < value && !answers[i])
    && scores.some((score, i) => score > value && answers[i]);
  return { value, reason: bracketed ? null : "crossing_not_bracketed" };
}
function firstGap(intervals: readonly Interval[], rows: readonly SimilarityPairRow[], expected: "YES" | "NO") {
  return intervals.find(([low, high]) => {
    const pairs = rows.filter(row => low <= row.similarity_score && row.similarity_score < high);
    return pairs.length === 0 || pairs.some(row => row.verdict !== expected);
  }) ?? null;
}
function supported(frozen: FrozenAdvice, config: ReviewJudgeKnobs): BoundDecision {
  const status = frozen.advice.supportedDates.length >= config.thresholds.nights_running_required ? "recommend" : "checking";
  const advice = { ...frozen.advice, status } as const;
  return { advice, frozen: { ...frozen, advice } };
}

export function discoverBound(side: ThresholdSide, inputs: AdviceInputs, config: ReviewJudgeKnobs, pull: number): BoundDecision {
  const { review, reading } = inputs, { thresholds: rules, draw } = config;
  let advice = boundAt(side, review, config);
  if (reading === null) return { advice: { ...advice, reason: inputs.missing } };
  const grid = adviceGrid(advice.reference, draw.slice_width), window = selectAdviceWindow(inputs, grid, config);
  advice = { ...advice, window: window.nights };
  const hold = (reason: string, gap: Interval | null = null): BoundDecision => ({ advice: { ...advice, reason, gap } });
  if (window.gap !== null) return hold("reference_not_bracketed", window.gap);
  const fit = (rows: readonly SimilarityPairRow[]) => crossing(rows, advice.target, pull, rules.pull_spread);
  const full = fit(window.near);
  if (full.reason !== null || full.value === null) return hold(full.reason!);
  const movement = (value: number) => gapDirection(value, grid.reference, rules.ignore_range);
  const direction = movement(full.value), fullTick = grid.tickFor(side, full.value);
  const fullGap = direction ? firstGap(grid.towards(fullTick), window.near, fullTick < 0 ? "YES" : "NO") : null;
  const results = [full.value];
  for (const remaining of window.omissions()) {
    const fitted = fit(remaining);
    if (fitted.reason !== null || fitted.value === null) return hold(`omission_${fitted.reason}`, fullGap);
    results.push(fitted.value);
  }
  if (results.some(value => movement(value) !== direction)) return hold("direction_unstable", fullGap);
  if (!direction) return hold("within_ignore_range");
  const extreme = side === "upper" ? Math.max(...results) : Math.min(...results);
  if (!grid.tickFor(side, extreme)) return hold("no_grid_move");
  const tick = side === "upper"
    ? grid.tickFor(side, Math.max(extreme, decimalAdd(review.lower, rules.smallest_gap)))
    : grid.tickFor(side, Math.min(extreme, decimalAdd(review.upper, -rules.smallest_gap)));
  const score = grid.edge(tick), lower = side === "lower" ? score : review.lower, upper = side === "upper" ? score : review.upper;
  if (!tick || (tick > 0) !== (direction > 0) || !drawableAdvice(lower, upper, config)) return hold("score_limits_or_band_spacing");
  const intervals = grid.towards(tick), expected = tick < 0 ? "YES" : "NO";
  let gap = firstGap(intervals, window.near, expected), reason = "unsupported_slice";
  for (const remaining of window.omissions()) {
    const missing = firstGap(intervals, remaining, expected);
    if (missing !== null && (gap === null || Math.abs(missing[0] - grid.reference) < Math.abs(gap[0] - grid.reference))) {
      gap = missing;
      reason = "omission_unsupported_slice";
    }
  }
  if (gap !== null) return hold(reason, gap);
  return supported({
    advice: { ...advice, candidate: score, supportedDates: [review.date] },
    intervals, expected, reading, used: window.articles,
  }, config);
}

export function restoreDiscovery(advice: BoundAdvice, intervals: readonly Interval[], inputs: AdviceInputs, config: ReviewJudgeKnobs) {
  if (inputs.reading === null || advice.candidate === null) return null;
  const window = selectAdviceWindow(inputs, adviceGrid(advice.reference, config.draw.slice_width), config);
  if (window.gap !== null) return null;
  const restored: FrozenAdvice = {
    advice: { ...advice, supportedDates: [inputs.review.date] }, intervals,
    expected: advice.candidate < advice.reference ? "YES" : "NO", reading: inputs.reading, used: window.articles,
  };
  return restored;
}

export function confirmBound(previous: FrozenAdvice, current: BoundAdvice, inputs: AdviceInputs, config: ReviewJudgeKnobs): BoundDecision {
  const { advice, intervals, expected, used } = previous, { review } = inputs;
  const stop = (origin: BoundAdvice, reason: string, gap: Interval | null = null): BoundDecision => ({
    advice: { ...origin, status: "hold", reason, gap },
  });
  if (current.reference !== advice.reference) return stop(current, "confirmation_reference_changed");
  if (current.target !== advice.target) return stop(current, "confirmation_target_changed");
  const last = advice.supportedDates.at(-1)!;
  if (review.date === last) return { advice: { ...advice, status: "checking", reason: "retry_not_confirmation" }, frozen: previous };
  if (last !== evidenceDays(review.date, 2)[0]) return stop(advice, "confirmation_not_consecutive", intervals[0]!);
  if (!sameReading(inputs.reading, previous.reading)) return stop(advice, "confirmation_reading_changed", intervals[0]!);
  const groups = linkedGroups(inputs.rows), excluded = new Set([...used].flatMap(key => groups.has(key) ? [groups.get(key)!] : []));
  const fresh = inputs.rows.filter(row => row.date === review.date && articleKeys(row).every(key => !excluded.has(groups.get(key)!))
    && intervals.some(([low, high]) => low <= row.similarity_score && row.similarity_score < high));
  const gap = firstGap(intervals, fresh, expected);
  if (gap !== null) return stop(advice, "confirmation_unsupported_slice", gap);
  const covered = new Set(fresh.flatMap(row => articleKeys(row).map(key => groups.get(key)!)));
  return supported({
    ...previous, advice: { ...advice, supportedDates: [...advice.supportedDates, review.date] },
    used: new Set([...used, ...[...groups].filter(([, group]) => covered.has(group)).map(([key]) => key)]),
  }, config);
}

export function compatibleBounds(review: AdviceReview, lower: BoundDecision, upper: BoundDecision, config: ReviewJudgeKnobs) {
  const active = (one: BoundDecision) => one.advice.status !== "hold" ? one.advice.candidate : null;
  const l = active(lower), u = active(upper);
  if ((l !== null || u !== null) && !drawableAdvice(l ?? review.lower, u ?? review.upper, config)) {
    const hold = (one: BoundDecision): BoundDecision => active(one) === null ? one
      : { advice: { ...one.advice, status: "hold", reason: "score_limits_or_band_spacing" } };
    return { lower: hold(lower), upper: hold(upper) };
  }
  return { lower, upper };
}
