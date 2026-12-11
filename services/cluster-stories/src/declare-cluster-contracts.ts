/** Which article windows, identities and results cross the cluster HTTP boundary? */
import { DigestItemIdSchema, hasClusterPlacementAddress, RunIdSchema, Sha256Schema, SlugSchema, TimestampSchema } from "@idhazh/common-contracts";
import { DrawSamplingSchema, DrawSliceSchema, Score, ScorePoolHistogram, UtcDay } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import { EncoderIdentitySchema, TextSkipCodeSchema } from "../../text-encoder/src/declare-encoder-contracts";
import { UtcCutoff } from "./cluster-utc";
import { CandidateClusterIds, ResolveClusterIdsRequest } from "./declare-cluster-identity";
import { CLUSTER_VERSION } from "./declare-cluster-paths";

export { Recipe, Settings } from "./declare-cluster-settings";
const Positive = z.int().positive();
const Count = z.int().nonnegative();
const Duration = z.number().finite().nonnegative();
const Finite = z.number().finite();
const Utf8 = z.string().refine(text => !/[\uD800-\uDFFF]/u.test(text));
const SourceUrl = Utf8.refine(value => /^https?:\/\/[^\p{White_Space}"'<>\\]+$/u.test(value)
  && [...value].length <= 2048);

export const Article = z.strictObject({
  item_id: DigestItemIdSchema, vertical: SlugSchema.nullable().default(null), source_url: SourceUrl, source_id: SlugSchema,
  source_name: Utf8.min(1), title: Utf8, summary: Utf8, published_at: TimestampSchema.nullable(),
  time_source: z.enum(["feed", "first_seen", "unknown"]).nullable(), band: z.enum(["high", "medium", "low"]),
  truncated: z.boolean(), rank_score: z.number().nullable(), introduced_by_run: Positive, carried_by: Positive.default(1),
}).refine(hasClusterPlacementAddress);
export type Article = z.infer<typeof Article>;
export const Placement = z.strictObject({ day: UtcDay, article: Article });
export type Placement = z.infer<typeof Placement>;

const windowShape = { date: UtcDay, cutoff: UtcCutoff, articles: z.array(Placement) };
const uniqueWindow = (window: { date: string; cutoff: string; articles: Placement[] }) =>
  window.cutoff.slice(0, 10) === window.date
  && window.articles.every(placement => placement.day <= window.date)
  && new Set(window.articles.map(({ article }) => article.item_id)).size === window.articles.length;
export const ArticleWindow = z.strictObject(windowShape).refine(uniqueWindow);
export type ArticleWindow = z.infer<typeof ArticleWindow>;

export const RecipeIdentity = z.strictObject({ recipe_sha256: Sha256Schema, encoder: EncoderIdentitySchema });
export type RecipeIdentity = z.infer<typeof RecipeIdentity>;

export const ClusterStoriesRequest = z.strictObject({ ...windowShape, uuid: ResolveClusterIdsRequest })
  .refine(request => uniqueWindow(request) && request.uuid.cutoff === request.cutoff);
export type ClusterStoriesRequest = z.infer<typeof ClusterStoriesRequest>;

export const Cluster = z.strictObject({
  anchor_item_id: z.string(), member_item_ids: z.array(z.string()), full_member_item_ids: z.array(z.string()),
  faithful_outlets_today: Count, total_outlets_today: Count, earlier_outlets_36h: Count,
  centroid_mean_cosine: Score.nullable(), centroid_min_cosine: Score.nullable(),
  unique_summary_count: Count, median_summary_words: Count,
});
export type Cluster = z.infer<typeof Cluster>;
export const Skip = z.strictObject({
  item_id: z.string(), role: z.enum(["full", "title"]).default("full"),
  code: z.union([TextSkipCodeSchema, z.enum(["OUT_OF_WINDOW", "MISSING_TIME"])]),
});
export type Skip = z.infer<typeof Skip>;
export const MergeTrigger = z.enum(["headline", "singleton_cosine", "title_relax", "centroid_guard"]);
export type MergeTrigger = z.infer<typeof MergeTrigger>;
export const DEFAULT_MERGES_BY_TRIGGER = Object.freeze({
  headline: 0, singleton_cosine: 0, centroid_guard: 0, title_relax: 0,
});
export const MergesByTrigger = z.strictObject({
  headline: Count.default(0),
  singleton_cosine: Count.default(0),
  centroid_guard: Count.default(0),
  title_relax: Count.default(0),
});
export type MergesByTrigger = z.infer<typeof MergesByTrigger>;
export const DEFAULT_CLUSTER_TOPOLOGY = Object.freeze({
  silhouette_grouped: null, silhouette_all: null,
  davies_bouldin_index: null, calinski_harabasz_index: null,
  dbcv_index: null, hubness_skewness_k10: null,
});
export const ClusterTopology = z.strictObject({
  silhouette_grouped: Score.nullable().default(null),
  silhouette_all: Score.nullable().default(null),
  davies_bouldin_index: Duration.nullable().default(null),
  calinski_harabasz_index: Duration.nullable().default(null),
  dbcv_index: Score.nullable().default(null),
  hubness_skewness_k10: Finite.nullable().default(null),
});
export type ClusterTopology = z.infer<typeof ClusterTopology>;
export const DEFAULT_CLUSTER_DIAGNOSTICS = Object.freeze({
  encode_elapsed_ms: 0,
  cluster_elapsed_ms: 0,
  vector_cache_hits: 0,
  merges_by_trigger: DEFAULT_MERGES_BY_TRIGGER,
  topology: DEFAULT_CLUSTER_TOPOLOGY,
});
export const ClusterDiagnostics = z.strictObject({
  encode_elapsed_ms: Duration.default(0),
  cluster_elapsed_ms: Duration.default(0),
  vector_cache_hits: Count.default(0),
  merges_by_trigger: MergesByTrigger.default(DEFAULT_MERGES_BY_TRIGGER),
  topology: ClusterTopology.default(DEFAULT_CLUSTER_TOPOLOGY),
});
export type ClusterDiagnostics = z.infer<typeof ClusterDiagnostics>;
export const ClusterStoriesResult = z.strictObject({
  version: z.literal(CLUSTER_VERSION), recipe: RecipeIdentity, clusters: z.array(Cluster),
  candidate: CandidateClusterIds, skips: z.array(Skip),
  diagnostics: ClusterDiagnostics.default(DEFAULT_CLUSTER_DIAGNOSTICS),
});
export type ClusterStoriesResult = z.infer<typeof ClusterStoriesResult>;

export const DrawStoryPairsRequest = z.strictObject({
  ...windowShape, lower_threshold: z.number().min(0).max(1), run_id: RunIdSchema, attempt: Positive,
  gaps: z.array(z.strictObject({ interval: DrawSliceSchema, reference: Score })).max(2),
}).refine(uniqueWindow);
export type DrawStoryPairsRequest = z.infer<typeof DrawStoryPairsRequest>;
export const DrawStoryPairsResult = z.strictObject({
  version: z.literal(CLUSTER_VERSION), recipe: RecipeIdentity,
  pairs: z.array(z.strictObject({
    left: z.string(), right: z.string(), cosine: Score, headline: z.boolean(), score: Score, bucket: z.string(),
    slice_low: z.number(), slice_high: z.number(), slice_pairs_available: Count, slice_pairs_judged: Count,
    slice_rank: Count, deal_index: Count,
  })),
  histogram: ScorePoolHistogram, sampling: DrawSamplingSchema,
  feedback_outcomes: z.array(z.string()), skips: z.array(Skip),
});
export type DrawStoryPairsResult = z.infer<typeof DrawStoryPairsResult>;

export const ClusterErrorCode = z.enum([
  "HOST_FORBIDDEN", "ORIGIN_FORBIDDEN", "LEASE_FORBIDDEN", "INVALID_REQUEST", "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA", "INPUT_TIMEOUT", "NOT_FOUND", "METHOD_NOT_ALLOWED", "BUSY", "ENCODER_FAILED",
  "RESPONSE_TOO_LARGE", "WORK_LIMIT",
]);
export type ClusterErrorCode = z.infer<typeof ClusterErrorCode>;
export const Refusal = z.strictObject({
  version: z.literal(CLUSTER_VERSION), status: z.literal("refused"), code: ClusterErrorCode,
});
export const Health = z.strictObject({
  version: z.literal(CLUSTER_VERSION), status: z.enum(["ready", "failed"]), pid: Positive, recipe: RecipeIdentity,
});
