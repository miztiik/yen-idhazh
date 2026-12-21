/** Declare the persisted preparation evidence consumed by similarity shards and settlement. */
import {
  DrawAttemptSchema, DrawSliceStratumSchema, DrawStratumSummarySchema, JUDGE_DECISION_STRATA, ScorePoolHistogram,
} from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
export * from "@idhazh/common-contracts/similarity-judge/preparation";

export const LEGACY_POOL_VERSION = "2026-11-21";
export const POOL_VERSION = "2026-12-11";
export const ScorePoolSchema = z.strictObject({
  ...DrawAttemptSchema.shape,
  version: z.enum([LEGACY_POOL_VERSION, POOL_VERSION]),
  histogram: ScorePoolHistogram,
  decision_strata: z.array(DrawStratumSummarySchema).length(JUDGE_DECISION_STRATA.length).nullable().default(null),
  slice_strata: z.array(DrawSliceStratumSchema).nullable().default(null),
});
export type ScorePool = z.infer<typeof ScorePoolSchema>;
