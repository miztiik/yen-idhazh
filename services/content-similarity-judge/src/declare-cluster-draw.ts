/** Validate the existing cluster HTTP draw and its admitted recipe. */
import { DigestItemIdSchema, hasClusterPlacementAddress, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  BucketSchema, DrawAttemptSchema, DrawSamplingSchema, DrawSliceSchema,
  DrawSliceStratumSchema, DrawStratumSummarySchema, JUDGE_DECISION_STRATA,
  JudgeDecisionStratumSchema, Score, ScorePoolHistogram, UtcDay, validateDecisionStrataCells,
} from "./declare-similarity-preparation";

const Positive = z.int().positive();
const Unit = z.number().min(0).max(1);
const Count = z.int().nonnegative();
const ItemId = DigestItemIdSchema;
const Timestamp = z.iso.datetime({ precision: 0 });
const LoneSurrogate = /[\uD800-\uDFFF]/u;
export const ClusterDrawArticle = z.object({
  item_id: ItemId, vertical: SlugSchema.nullish(), source_url: z.string().max(2048).regex(/^https?:\/\/[^\s"'<>\\]+$/),
  source_id: SlugSchema, source_name: z.string().min(1), title: z.string(), summary: z.string(),
  published_at: Timestamp.nullable().default(null),
  time_source: z.enum(["feed", "first_seen", "unknown"]).nullable().default(null),
  band: z.enum(["high", "medium", "low"]), truncated: z.boolean().default(false),
  rank_score: z.number().nonnegative().nullable().default(null),
  introduced_by_run: Positive, carried_by: Positive.nullish().transform(count => count ?? 1),
}).refine(article => hasClusterPlacementAddress(article)
  && !LoneSurrogate.test(article.title) && !LoneSurrogate.test(article.summary))
  .transform(({ vertical, ...one }) => vertical == null ? one : { ...one, vertical });

export const ClusterDrawRequest = z.strictObject({
  ...DrawAttemptSchema.shape, cutoff: Timestamp,
  articles: z.array(z.strictObject({ day: UtcDay, article: ClusterDrawArticle })),
  lower_threshold: Unit, gaps: z.array(z.strictObject({ interval: DrawSliceSchema, reference: Score })).max(2),
});
export type ClusterDrawRequest = z.infer<typeof ClusterDrawRequest>;

export const EncoderPresetFile = z.string().regex(/^config\/text-encoder\/presets\/[a-z0-9-]+\.json$/);
export const RecipeIdentity = z.strictObject({
  recipe_sha256: Sha256Schema,
  score_sha256: Sha256Schema,
  encoder: z.strictObject({
    model_id: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
      .refine(id => id.split("/").every(part => part !== "." && part !== "..")),
    revision: z.string().regex(/^[0-9a-f]{40}$/), preset_sha256: Sha256Schema,
    runtime: z.literal("transformers-js-onnx-fp32"), dimensions: z.literal(768), max_tokens: Positive.max(8192),
  }),
});
export type RecipeIdentity = z.infer<typeof RecipeIdentity>;
export const ClusterDrawRecipe = z.strictObject({
  kind: z.literal("recipe"), recipe: RecipeIdentity, window_hours: z.number().positive(),
  merge_floor: Unit, cosine_weight: Unit, pair_budget: Positive,
});
export type ClusterDrawRecipe = z.infer<typeof ClusterDrawRecipe>;

export const ClusterDrawResult = z.strictObject({
  version: z.literal("2026-12-06"), recipe: RecipeIdentity, histogram: ScorePoolHistogram, sampling: DrawSamplingSchema,
  decision_strata: z.array(DrawStratumSummarySchema).length(JUDGE_DECISION_STRATA.length).nullable().default(null),
  slice_strata: z.array(DrawSliceStratumSchema).nullable().default(null),
  pairs: z.array(z.strictObject({
    left: ItemId, right: ItemId, cosine: Score, score: Score, rescaled_score: Score.nullable().default(null),
    headline: z.boolean(), bucket: BucketSchema,
    slice_low: Score, slice_high: Score, slice_pairs_available: Positive, slice_pairs_judged: Positive,
    slice_rank: Count, deal_index: Count,
    decision_stratum: JudgeDecisionStratumSchema.nullable().default(null),
    stratum_eligible_count: Positive.nullable().default(null),
    stratum_sampled_count: Positive.nullable().default(null),
    stratum_sampling_probability: Unit.nullable().default(null),
  })),
  feedback_outcomes: z.array(z.enum(["applied", "no_eligible_target", "no_movable_slots"])).max(2),
  skips: z.array(z.strictObject({
    item_id: ItemId, role: z.enum(["full", "title"]),
    code: z.enum(["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT", "OUT_OF_WINDOW", "MISSING_TIME"]),
  })),
}).refine(result => validateDecisionStrataCells(
  result.sampling.slices.length,
  result.sampling.pair_budget,
  result.decision_strata,
  result.slice_strata,
));
export type ClusterDrawResult = z.infer<typeof ClusterDrawResult>;
// Dated paths and refusal codes identify the existing Python wire protocol.
export const DRAW_PATH = "/api/2026-12-06/draw-story-pairs";
export const HEALTH_PATH = "/api/2026-12-06/get-cluster-stories-health";
export const LEASE_HEADER = "x-cluster-stories-lease";
export const ClusterHealth = z.strictObject({
  version: z.literal("2026-12-06"), status: z.enum(["ready", "failed"]), pid: Positive, recipe: RecipeIdentity,
});
export const ClusterRefusal = z.strictObject({
  version: z.literal("2026-12-06"), status: z.literal("refused"),
  code: z.enum(["HOST_FORBIDDEN", "ORIGIN_FORBIDDEN", "LEASE_FORBIDDEN", "INVALID_REQUEST", "BODY_TOO_LARGE",
    "UNSUPPORTED_MEDIA", "INPUT_TIMEOUT", "NOT_FOUND", "METHOD_NOT_ALLOWED", "BUSY", "ENCODER_FAILED",
    "RESPONSE_TOO_LARGE", "WORK_LIMIT"]),
});

export type ClusterDraw = {
  recipe: ClusterDrawRecipe;
  draw: (request: ClusterDrawRequest, signal: AbortSignal) => Promise<ClusterDrawResult>;
};
