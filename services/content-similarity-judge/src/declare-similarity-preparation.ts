/** Declare the persisted preparation evidence consumed by similarity shards and settlement. */
import { RunIdSchema, Sha256Schema } from "@idhazh/common-contracts";
import { z } from "zod";

export const DRAW_VERSION = "2026-11-30";
export const SAMPLING_VERSION = "2026-11-29";
export const POOL_VERSION = "2026-11-21";
export const MAX_SCORE_BINS = 200;
export const BUCKETS = ["fully_dissimilar", "lower_thin", "middle_coarse", "upper_thin", "fully_similar"] as const;
export const BucketSchema = z.enum(BUCKETS);
export type Bucket = z.infer<typeof BucketSchema>;
export const Score = z.number().min(-1).max(1);
export const UtcDay = z.iso.date().refine(day => !day.startsWith("0000-"));
export const DrawAttemptSchema = z.strictObject({
  date: UtcDay,
  run_id: RunIdSchema,
  attempt: z.int().positive(),
}).refine(key => UtcDay.safeParse(key.run_id.slice(0, 10)).success && key.run_id.slice(0, 10) >= key.date);
export type DrawAttempt = z.infer<typeof DrawAttemptSchema>;
export const sameAttempt = (left: DrawAttempt, right: DrawAttempt) =>
  left.date === right.date && left.run_id === right.run_id && left.attempt === right.attempt;
export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export const ScoreIntervalSchema = z.strictObject({ low: Score, high: Score }).refine(one => one.low < one.high);
export const DrawSliceSchema = ScoreIntervalSchema.safeExtend({ bucket: BucketSchema });
export type DrawSlice = z.infer<typeof DrawSliceSchema>;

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

export const ScorePoolHistogram = z.strictObject({
    stamp: Sha256Schema,
    edges: z.array(Score).min(2).max(MAX_SCORE_BINS + 1),
    counts: z.array(z.int().nonnegative()).min(1).max(MAX_SCORE_BINS),
}).refine(({ edges, counts }) => edges.length === counts.length + 1 && edges[0] === -1 && edges.at(-1) === 1
  && edges.every((edge, i) => i === 0 || edges[i - 1]! < edge));
export const ScorePoolSchema = z.strictObject({
  ...DrawAttemptSchema.shape,
  version: z.literal(POOL_VERSION),
  histogram: ScorePoolHistogram,
});
export type ScorePool = z.infer<typeof ScorePoolSchema>;

export function bisectRight(edges: readonly number[], value: number): number {
  let low = 0, high = edges.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (edges[mid]! <= value) low = mid + 1;
    else high = mid;
  }
  return low;
}
