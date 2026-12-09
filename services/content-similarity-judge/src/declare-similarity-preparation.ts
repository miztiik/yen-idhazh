/** Declare the persisted preparation evidence consumed by similarity shards and settlement. */
import { DrawAttemptSchema, ScorePoolHistogram } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";

export {
  BUCKETS, BucketSchema, DrawAttemptSchema, DrawSamplingSchema, DrawSliceSchema, MAX_SCORE_BINS,
  SAMPLING_VERSION, Score, ScoreIntervalSchema, ScorePoolHistogram, UtcDay, sameAttempt,
  type Bucket, type DrawAttempt, type DrawSampling, type DrawSlice,
} from "@idhazh/common-contracts/story-draw/contract";
export { bisectRight } from "@idhazh/common-contracts/story-draw/grid";

export const DRAW_VERSION = "2026-11-30";
export const POOL_VERSION = "2026-11-21";
export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export const ScorePoolSchema = z.strictObject({
  ...DrawAttemptSchema.shape,
  version: z.literal(POOL_VERSION),
  histogram: ScorePoolHistogram,
});
export type ScorePool = z.infer<typeof ScorePoolSchema>;
