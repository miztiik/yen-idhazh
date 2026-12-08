/** Validate the private process exchange for the existing cluster draw contract. */
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { BucketSchema, DrawAttemptSchema, DrawSamplingSchema, DrawSliceSchema, Score, ScorePoolHistogram, UtcDay } from "./declare-similarity-preparation";

const Positive = z.int().positive();
const Unit = z.number().min(0).max(1);
const Count = z.int().nonnegative();
const ItemId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/);
const Timestamp = z.iso.datetime({ precision: 0 });
const LoneSurrogate = /[\uD800-\uDFFF]/u;
export const ClusterDrawArticle = z.object({
  item_id: ItemId, vertical: SlugSchema, source_url: z.string().max(2048).regex(/^https?:\/\/[^\s"'<>\\]+$/),
  source_id: SlugSchema, source_name: z.string().min(1), title: z.string(), summary: z.string(),
  published_at: Timestamp.nullable().default(null),
  time_source: z.enum(["feed", "first_seen", "unknown"]).nullable().default(null),
  band: z.enum(["high", "medium", "low"]), truncated: z.boolean().default(false),
  rank_score: z.number().nonnegative().nullable().default(null),
  introduced_by_run: Positive, carried_by: Positive.nullish().transform(count => count ?? 1),
}).refine(article => article.item_id.startsWith(`${article.vertical}-`)
  && !LoneSurrogate.test(article.title) && !LoneSurrogate.test(article.summary));

export const ClusterDrawRequest = z.strictObject({
  ...DrawAttemptSchema.shape, cutoff: Timestamp,
  articles: z.array(z.strictObject({ day: UtcDay, article: ClusterDrawArticle })),
  lower_threshold: Unit, gaps: z.array(z.strictObject({ interval: DrawSliceSchema, reference: Score })).max(2),
});
export type ClusterDrawRequest = z.infer<typeof ClusterDrawRequest>;

export const EncoderPresetFile = z.string().regex(/^config\/text-encoder\/presets\/[a-z0-9-]+\.json$/);
export const RecipeIdentity = z.strictObject({
  recipe_sha256: Sha256Schema,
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

const ClusterDrawResult = z.strictObject({
  version: z.literal("2026-12-06"), recipe: RecipeIdentity, histogram: ScorePoolHistogram, sampling: DrawSamplingSchema,
  pairs: z.array(z.strictObject({
    left: ItemId, right: ItemId, cosine: Score, score: Score, headline: z.boolean(), bucket: BucketSchema,
    slice_low: Score, slice_high: Score, slice_pairs_available: Positive, slice_pairs_judged: Positive,
    slice_rank: Count, deal_index: Count,
  })),
  feedback_outcomes: z.array(z.enum(["applied", "no_eligible_target", "no_movable_slots"])).max(2),
  skips: z.array(z.strictObject({
    item_id: ItemId, role: z.enum(["full", "title"]),
    code: z.enum(["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT", "OUT_OF_WINDOW", "MISSING_TIME"]),
  })),
});
export type ClusterDrawResult = z.infer<typeof ClusterDrawResult>;
export const ClusterDrawReply = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("draw"), result: ClusterDrawResult }),
  z.strictObject({ kind: z.literal("refused"), code: z.enum(["INVALID_DRAW_REQUEST", "DRAW_FAILED", "REPLY_TOO_LARGE"]) }),
]);

export type ClusterDraw = {
  recipe: ClusterDrawRecipe;
  draw: (request: ClusterDrawRequest, signal: AbortSignal) => Promise<ClusterDrawResult>;
};
