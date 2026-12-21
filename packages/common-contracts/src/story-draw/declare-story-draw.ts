/** Declare the score grid, draw settings and sampling evidence shared with settlement. */
import { z } from "zod";
import { RunIdSchema, Sha256Schema } from "../schemas/primitives";

export const SAMPLING_VERSION = "2026-11-29";
export const MAX_SCORE_BINS = 200;
export const BUCKETS = ["fully_dissimilar", "lower_thin", "middle_coarse", "upper_thin", "fully_similar"] as const;
export const BucketSchema = z.enum(BUCKETS);
export type Bucket = z.infer<typeof BucketSchema>;
export const JUDGE_DECISION_STRATA = [
  "accepted_merge",
  "title_relaxed_merge",
  "headline_override",
  "same_outlet_fold",
  "anchor_vetoed",
  "near_floor_rejected",
  "random_noncandidate",
] as const;
export const PRIORITY_DRAW_STRATA = [
  "accepted_merge",
  "title_relaxed_merge",
  "same_outlet_fold",
  "anchor_vetoed",
  "near_floor_rejected",
] as const;
export const JudgeDecisionStratumSchema = z.enum(JUDGE_DECISION_STRATA);
export type JudgeDecisionStratum = z.infer<typeof JudgeDecisionStratumSchema>;
export const Score = z.number().min(-1).max(1);
export const UtcDay = z.iso.date().refine(day => !day.startsWith("0000-"));

// Ignore floating-point noise when a quotient should sit on a whole slice.
export const GRID_NOISE = 1e-9;
const NonNegativeCount = z.int().nonnegative();
const PositiveCount = z.int().positive();
const UnitShare = z.number().min(0).max(1);
const UnitPositive = z.number().gt(0).max(1);
export const DrawKnobs = z.strictObject({
  pair_budget: PositiveCount,
  slice_width: UnitPositive,
  thin_band_half_width: UnitPositive,
  coarse_slice_width: UnitPositive,
  bucket_weights: z.record(BucketSchema, PositiveCount),
  lower_slice_edge_ratio: UnitPositive.nullable().default(null),
  upper_slice_edge_ratio: UnitPositive.nullable().default(null),
  slice_overflow_factor: z.number().min(1).default(1),
  min_pairs_per_slice: PositiveCount.default(1),
  thresholds_lookback_days: PositiveCount,
}).refine(draw => [1, draw.thin_band_half_width, draw.coarse_slice_width].every(width => {
  const ticks = width / draw.slice_width;
  return ticks >= 1 - GRID_NOISE && Number.isSafeInteger(Math.round(ticks)) && Math.abs(ticks - Math.round(ticks)) <= GRID_NOISE;
}), "Similarity widths must be whole thin slices");
export type DrawKnobs = z.infer<typeof DrawKnobs>;

export const DrawAttemptSchema = z.strictObject({
  date: UtcDay,
  run_id: RunIdSchema,
  attempt: z.int().positive(),
}).refine(key => UtcDay.safeParse(key.run_id.slice(0, 10)).success && key.run_id.slice(0, 10) >= key.date);
export type DrawAttempt = z.infer<typeof DrawAttemptSchema>;
export const sameAttempt = (left: DrawAttempt, right: DrawAttempt) =>
  left.date === right.date && left.run_id === right.run_id && left.attempt === right.attempt;

export const ScoreIntervalSchema = z.strictObject({ low: Score, high: Score }).refine(one => one.low < one.high);
export const DrawSliceSchema = ScoreIntervalSchema.safeExtend({ bucket: BucketSchema });
export type DrawSlice = z.infer<typeof DrawSliceSchema>;

const PROBABILITY_TOLERANCE = 1e-6;
export const DrawStratumSummarySchema = z.strictObject({
  stratum: JudgeDecisionStratumSchema,
  eligible_count: NonNegativeCount,
  sampled_count: NonNegativeCount,
  sampling_probability: UnitShare,
}).refine(entry => entry.sampled_count <= entry.eligible_count
  && Math.abs(
    entry.sampling_probability - (entry.eligible_count === 0 ? 0 : entry.sampled_count / entry.eligible_count),
  ) <= PROBABILITY_TOLERANCE);
export type DrawStratumSummary = z.infer<typeof DrawStratumSummarySchema>;

export const DrawSliceStratumSchema = z.strictObject({
  slice_index: NonNegativeCount,
  stratum: JudgeDecisionStratumSchema,
  eligible_count: PositiveCount,
  sampled_count: NonNegativeCount,
}).refine(entry => entry.sampled_count <= entry.eligible_count);
export type DrawSliceStratum = z.infer<typeof DrawSliceStratumSchema>;

export const DrawSamplingSchema = z.strictObject({
  ...DrawAttemptSchema.shape,
  version: z.literal(SAMPLING_VERSION),
  merge_floor: Score,
  lower_threshold: Score,
  lower_anchor: Score,
  half_width: Score.refine(value => value > 0),
  pair_budget: z.int().positive(),
  slices: z.array(DrawSliceSchema).min(1),
  feedback_source: DrawAttemptSchema.nullable().default(null),
}).refine(draw => {
  if (!DrawAttemptSchema.safeParse({ date: draw.date, run_id: draw.run_id, attempt: draw.attempt }).success) return false;
  const { slices, pair_budget, lower_anchor, lower_threshold, merge_floor, feedback_source } = draw;
  const first = slices[0]!, last = slices.at(-1)!;
  const lower = slices.filter(one => one.bucket === "lower_thin");
  const upper = slices.filter(one => one.bucket === "upper_thin");
  return slices.length <= pair_budget + BUCKETS.length
    && first.bucket === "fully_dissimilar" && first.low === -1 && last.bucket === "fully_similar" && last.high === 1
    && slices.every((one, i) => i === 0 || (slices[i - 1]!.high === one.low
      && BUCKETS.indexOf(slices[i - 1]!.bucket) <= BUCKETS.indexOf(one.bucket)))
    && lower.length > 0 && lower[0]!.low < lower_anchor && lower_anchor <= lower_threshold && lower_threshold < lower.at(-1)!.high
    && upper.length > 0 && upper[0]!.low < merge_floor && merge_floor < upper.at(-1)!.high
    && (feedback_source === null || feedback_source.date < draw.date);
}, "Similarity sampling must partition the signed range in bucket order around both references");
export type DrawSampling = z.infer<typeof DrawSamplingSchema>;

export function validateDecisionStrataCells(
  sliceCount: number,
  pairBudget: number | null,
  decisionStrata: readonly DrawStratumSummary[] | null,
  sliceStrata: readonly DrawSliceStratum[] | null,
): boolean {
  if (decisionStrata === null) return sliceStrata === null;
  if (decisionStrata.length !== JUDGE_DECISION_STRATA.length) return false;
  if (!decisionStrata.every((entry, idx) => entry.stratum === JUDGE_DECISION_STRATA[idx])) return false;
  if (pairBudget !== null && decisionStrata.reduce((sum, entry) => sum + entry.sampled_count, 0) > pairBudget) return false;
  if (sliceStrata === null) return true;
  const orderedCells = sliceStrata.every((cell, idx) => {
    if (cell.slice_index >= sliceCount) return false;
    if (idx === 0) return true;
    const prev = sliceStrata[idx - 1]!;
    return prev.slice_index < cell.slice_index || (
      prev.slice_index === cell.slice_index
      && JUDGE_DECISION_STRATA.indexOf(prev.stratum) < JUDGE_DECISION_STRATA.indexOf(cell.stratum)
    );
  });
  if (!orderedCells) return false;
  return decisionStrata.every(summary => {
    const matching = sliceStrata.filter(cell => cell.stratum === summary.stratum);
    return matching.reduce((sum, cell) => sum + cell.eligible_count, 0) === summary.eligible_count
      && matching.reduce((sum, cell) => sum + cell.sampled_count, 0) === summary.sampled_count;
  });
}

export const ScorePoolHistogram = z.strictObject({
  stamp: Sha256Schema,
  edges: z.array(Score).min(2).max(MAX_SCORE_BINS + 1),
  counts: z.array(z.int().nonnegative()).min(1).max(MAX_SCORE_BINS),
}).refine(({ edges, counts }) => edges.length === counts.length + 1 && edges[0] === -1 && edges.at(-1) === 1
  && edges.every((edge, i) => i === 0 || edges[i - 1]! < edge));
export type ScorePoolHistogram = z.infer<typeof ScorePoolHistogram>;
