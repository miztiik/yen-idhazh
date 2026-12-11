/** Declare the persisted preparation evidence consumed by similarity shards and settlement. */
import {
  DrawAttemptSchema,
  DrawSliceStratumSchema,
  DrawStratumSummarySchema,
  JUDGE_DECISION_STRATA,
  ScorePoolHistogram,
} from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";

export {
  BUCKETS, BucketSchema, DrawAttemptSchema, DrawSamplingSchema, DrawSliceSchema,
  DrawSliceStratumSchema, DrawStratumSummarySchema, JUDGE_DECISION_STRATA, JudgeDecisionStratumSchema,
  MAX_SCORE_BINS, PRIORITY_DRAW_STRATA, SAMPLING_VERSION,
  Score, ScoreIntervalSchema, ScorePoolHistogram, UtcDay, sameAttempt,
  validateDecisionStrataCells,
  type Bucket, type DrawAttempt, type DrawSampling, type DrawSlice,
  type DrawSliceStratum, type DrawStratumSummary, type JudgeDecisionStratum,
} from "@idhazh/common-contracts/story-draw/contract";
export { bisectRight } from "@idhazh/common-contracts/story-draw/grid";

export const DRAW_VERSION = "2026-12-11";
export const LEGACY_POOL_VERSION = "2026-11-21";
export const POOL_VERSION = "2026-12-11";
export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export const ScorePoolSchema = z.strictObject({
  ...DrawAttemptSchema.shape,
  version: z.enum([LEGACY_POOL_VERSION, POOL_VERSION]),
  histogram: ScorePoolHistogram,
  decision_strata: z.array(DrawStratumSummarySchema).length(JUDGE_DECISION_STRATA.length).nullable().default(null),
  slice_strata: z.array(DrawSliceStratumSchema).nullable().default(null),
});
export type ScorePool = z.infer<typeof ScorePoolSchema>;
