/** Share draw identities and scalar vocabularies used by stored judge diagnostics. */

export {
  BUCKETS, BucketSchema, DrawAttemptSchema, DrawSamplingSchema, DrawSliceSchema,
  DrawSliceStratumSchema, DrawStratumSummarySchema, JUDGE_DECISION_STRATA, JudgeDecisionStratumSchema,
  MAX_SCORE_BINS, PRIORITY_DRAW_STRATA, SAMPLING_VERSION,
  Score, ScoreIntervalSchema, ScorePoolHistogram, UtcDay, sameAttempt,
  validateDecisionStrataCells,
  type Bucket, type DrawAttempt, type DrawSampling, type DrawSlice,
  type DrawSliceStratum, type DrawStratumSummary, type JudgeDecisionStratum,
} from "../story-draw/declare-story-draw";
export { bisectRight } from "../story-draw/cut-story-draw-grid";

export const DRAW_VERSION = "2026-12-11";
export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
