/** Which article windows, identities and results cross the cluster HTTP boundary? */
import {
  CommitShaSchema, DigestItemIdSchema, hasClusterPlacementAddress,
  NonEmptySchema, RecordedInstantSchema, RunIdSchema, Sha256Schema, SlugSchema,
  STORY_CLUSTERS_ROW_VERSION, StoryClustersRollupSchema, StoryClustersRowSchema,
  TimestampSchema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import type { StoryClustersRollup, StoryClustersRow } from "@idhazh/common-contracts";
import { DigestLeadReasonKindSchema } from "@idhazh/common-contracts/schemas/digest-day";
import {
  DrawSamplingSchema,
  DrawSliceSchema,
  DrawSliceStratumSchema,
  DrawStratumSummarySchema,
  JUDGE_DECISION_STRATA,
  JudgeDecisionStratumSchema,
  Score,
  ScorePoolHistogram,
  UtcDay,
  validateDecisionStrataCells,
} from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import { EncoderIdentitySchema, TextSkipCodeSchema } from "./declare-encoder-client-contracts";
import {
  SelectTopStoriesResponseSchema, TopStoriesPolicySchema, WatchlistEntrySchema,
} from "./declare-top-stories-client-contracts";
import type { SelectTopStoriesResponse } from "./declare-top-stories-client-contracts";
import { UtcCutoff, UtcInstant } from "./cluster-utc";
import {
  CandidateClusterIds, LifecycleChange, ResolveClusterIdsRequest,
} from "./declare-cluster-identity";
import { ASSEMBLE_STORY_DAY_VERSION, CLUSTER_VERSION } from "./declare-cluster-paths";

export { Recipe, Settings } from "./declare-cluster-settings";
export type { SelectTopStoriesResponse, StoryClustersRollup };
export { STORY_CLUSTERS_ROW_VERSION, StoryClustersRollupSchema };
export const EARLIER_OUTLETS_MAX = 3 as const;
const Positive = z.int().positive();
const Count = z.int().nonnegative();
const Duration = z.number().finite().nonnegative();
const Finite = z.number().finite();
const Utf8 = z.string().refine(text => !/[\uD800-\uDFFF]/u.test(text));
const SourceUrl = Utf8.refine(value => /^https?:\/\/[^\p{White_Space}"'<>\\]+$/u.test(value)
  && [...value].length <= 2048);
export const LoopbackOriginSchema = z.string()
  .regex(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}$/)
  .refine(origin => Number(origin.slice(origin.lastIndexOf(":") + 1)) <= 65535);
export const SafeVarRelPathSchema = z.string().max(512)
  .regex(/^backend\/var\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/)
  .refine(path => path.split("/").every(segment => segment !== "." && segment !== ".."));
export const SafeStateRelPathSchema = z.string().max(512)
  .regex(/^(?:state|backend\/var\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)$/)
  .refine(path => path.split("/").every(segment => segment !== "." && segment !== ".."));

export const Article = z.strictObject({
  item_id: DigestItemIdSchema, vertical: SlugSchema.nullable().default(null), source_url: SourceUrl, source_id: SlugSchema,
  source_name: Utf8.min(1), title: Utf8, summary: Utf8, published_at: TimestampSchema.nullable(),
  time_source: z.enum(["feed", "first_seen", "unknown"]).nullable(), band: z.enum(["high", "medium", "low"]),
  truncated: z.boolean(), rank_score: z.number().nullable(), introduced_by_run: Positive, carried_by: Positive.default(1),
  article_kind: SlugSchema.nullable().optional(),
  source_kind: SlugSchema.nullable().optional(),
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

export const RecipeIdentity = z.strictObject({
  recipe_sha256: Sha256Schema, score_sha256: Sha256Schema, encoder: EncoderIdentitySchema,
});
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
export const MergeGuardVeto = z.enum(["anchor", "same_outlet", "diameter"]);
export type MergeGuardVeto = z.infer<typeof MergeGuardVeto>;
export const DEFAULT_MERGES_VETOED_BY_GUARD = Object.freeze({
  anchor: 0, same_outlet: 0, diameter: 0,
});
export const MergesVetoedByGuard = z.strictObject({
  anchor: Count.default(0),
  same_outlet: Count.default(0),
  diameter: Count.default(0),
});
export type MergesVetoedByGuard = z.infer<typeof MergesVetoedByGuard>;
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
  vector_cache_misses: 0,
  merges_by_trigger: DEFAULT_MERGES_BY_TRIGGER,
  merges_vetoed_by_guard: DEFAULT_MERGES_VETOED_BY_GUARD,
  topology: DEFAULT_CLUSTER_TOPOLOGY,
});
export const ClusterDiagnostics = z.strictObject({
  encode_elapsed_ms: Duration.default(0),
  cluster_elapsed_ms: Duration.default(0),
  vector_cache_hits: Count.default(0),
  vector_cache_misses: Count.default(0),
  merges_by_trigger: MergesByTrigger.default(DEFAULT_MERGES_BY_TRIGGER),
  merges_vetoed_by_guard: MergesVetoedByGuard.default(DEFAULT_MERGES_VETOED_BY_GUARD),
  topology: ClusterTopology.default(DEFAULT_CLUSTER_TOPOLOGY),
});
export type ClusterDiagnostics = z.infer<typeof ClusterDiagnostics>;
export const ClusterStoriesResult = z.strictObject({
  version: z.literal(CLUSTER_VERSION), recipe: RecipeIdentity, clusters: z.array(Cluster),
  candidate: CandidateClusterIds, skips: z.array(Skip),
  diagnostics: ClusterDiagnostics.default(DEFAULT_CLUSTER_DIAGNOSTICS),
});
export type ClusterStoriesResult = z.infer<typeof ClusterStoriesResult>;

export const EarlierStoryProjection = z.strictObject({
  date: UtcDay,
  item_id: DigestItemIdSchema,
  source_name: Utf8.min(1),
});
export type EarlierStoryProjection = z.infer<typeof EarlierStoryProjection>;

export const ProjectedStoryItem = z.strictObject({
  item_id: DigestItemIdSchema,
  same_story_as: DigestItemIdSchema.nullable(),
  also_covered_by: Count.nullable(),
  also_ran_earlier: z.array(EarlierStoryProjection).max(EARLIER_OUTLETS_MAX),
  newsrooms_previous_day: Positive.nullable(),
  story_newsrooms: Positive.nullable(),
});
export type ProjectedStoryItem = z.infer<typeof ProjectedStoryItem>;

export const AssembleStoryItem = z.strictObject({
  item_id: DigestItemIdSchema,
  vertical: SlugSchema.nullable().default(null),
  section_id: SlugSchema.nullable().default(null),
  source_url: SourceUrl,
  source_id: SlugSchema,
  source_name: Utf8.min(1),
  title: Utf8,
  summary: Utf8,
  published_at: TimestampSchema.nullable(),
  time_source: z.enum(["feed", "first_seen", "unknown"]).nullable(),
  band: z.enum(["high", "medium", "low"]),
  truncated: z.boolean(),
  rank_score: Finite.nullable(),
  introduced_by_run: Positive,
  carried_by: Count.nullable().default(null),
  article_kind: SlugSchema.nullable().optional(),
  source_kind: SlugSchema.nullable().optional(),
  same_story_as: DigestItemIdSchema.nullable().default(null),
  also_covered_by: Count.nullable().default(null),
  also_ran_earlier: z.array(EarlierStoryProjection).max(EARLIER_OUTLETS_MAX).default([]),
  newsrooms_previous_day: Positive.nullable().default(null),
  story_newsrooms: Positive.nullable().default(null),
}).refine(hasClusterPlacementAddress);
export type AssembleStoryItem = z.infer<typeof AssembleStoryItem>;

export const TopStoriesSelectionInput = z.strictObject({
  generated_at: RecordedInstantSchema,
  watchlist: z.array(WatchlistEntrySchema),
  desk_names: z.record(NonEmptySchema, NonEmptySchema),
  policy: TopStoriesPolicySchema,
  request_timeout_ms: Positive,
  max_response_bytes: Positive,
});
export type TopStoriesSelectionInput = z.infer<typeof TopStoriesSelectionInput>;

export const AssembleStoryDayRequest = z.strictObject({
  version: z.literal(ASSEMBLE_STORY_DAY_VERSION),
  date: UtcDay,
  now: UtcCutoff,
  prepared_cutoff: UtcCutoff.nullable().default(null),
  publish: z.boolean(),
  accepted_base: CommitShaSchema,
  source_delivery: RunIdSchema,
  base_dir: SafeVarRelPathSchema,
  published_window_days: z.int().refine(days => days === -1 || days >= 1),
  items: z.array(AssembleStoryItem),
  fresh_item_ids: z.array(DigestItemIdSchema),
  top_stories: TopStoriesSelectionInput.nullable().default(null),
}).superRefine((request, ctx) => {
  const itemIds = new Set<string>();
  for (const item of request.items) {
    if (itemIds.has(item.item_id)) {
      ctx.addIssue({ code: "custom", path: ["items"], message: "items must not repeat item_id" });
      return;
    }
    itemIds.add(item.item_id);
  }
  const freshIds = new Set(request.fresh_item_ids);
  if (freshIds.size !== request.fresh_item_ids.length) {
    ctx.addIssue({ code: "custom", path: ["fresh_item_ids"], message: "fresh_item_ids must not repeat item_id" });
    return;
  }
  for (const id of freshIds) {
    if (!itemIds.has(id)) {
      ctx.addIssue({ code: "custom", path: ["fresh_item_ids"], message: "fresh_item_ids must belong to items" });
      return;
    }
  }
});
export type AssembleStoryDayRequest = z.infer<typeof AssembleStoryDayRequest>;

export const AcceptedStoryClustersObservation = StoryClustersRowSchema;
export type AcceptedStoryClustersObservation = StoryClustersRow;

export const SettledStoryClusterState = z.strictObject({
  accepted_base: CommitShaSchema,
  source_delivery: RunIdSchema,
  recipe_sha256: Sha256Schema,
  max_lifecycle_entries: Positive,
  observation_revision: Positive,
  previous: AcceptedStoryClustersObservation.nullable(),
  candidate: CandidateClusterIds,
  grouping_eligible_item_ids: z.array(DigestItemIdSchema),
  settled_lifecycle: z.array(LifecycleChange),
  rollup: StoryClustersRollupSchema.nullable().default(null),
});
export type SettledStoryClusterState = z.infer<typeof SettledStoryClusterState>;

export const PreparedDigestLead = z.strictObject({
  item_id: DigestItemIdSchema,
  reason: NonEmptySchema,
  reason_kind: DigestLeadReasonKindSchema,
  reason_subject: NonEmptySchema.nullable(),
});
export type PreparedDigestLead = z.infer<typeof PreparedDigestLead>;

export const PreparedStoryDay = z.strictObject({
  version: z.literal(ASSEMBLE_STORY_DAY_VERSION),
  recipe: RecipeIdentity,
  date: UtcDay,
  same_story_floor_applied: Score,
  projected_items: z.array(ProjectedStoryItem),
  leads: z.array(PreparedDigestLead),
  candidate_cluster_state: SettledStoryClusterState.nullable(),
  top_stories_observations: SelectTopStoriesResponseSchema.nullable(),
  diagnostics: ClusterDiagnostics.default(DEFAULT_CLUSTER_DIAGNOSTICS),
});
export type PreparedStoryDay = z.infer<typeof PreparedStoryDay>;

export const StoryServicesBinding = z.strictObject({
  version: z.literal(ASSEMBLE_STORY_DAY_VERSION),
  cluster_origin: LoopbackOriginSchema,
  cluster_pid: Positive,
  lease: z.string().regex(/^(?:[0-9a-f]{2}){16,}$/),
  recipe_sha256: Sha256Schema,
  window_hours: z.number().positive(),
  max_lifecycle_entries: Positive,
  request_timeout_ms: Positive,
  max_response_bytes: Positive,
  top_stories_origin: LoopbackOriginSchema,
});
export type StoryServicesBinding = z.infer<typeof StoryServicesBinding>;

export const RecordStoryClustersRequest = z.strictObject({
  version: z.literal(ASSEMBLE_STORY_DAY_VERSION),
  state_dir: SafeStateRelPathSchema,
  digest_json: Utf8.min(2),
  candidate: CandidateClusterIds,
  previous: AcceptedStoryClustersObservation.nullable(),
  recipe_sha256: Sha256Schema,
  identity: WriterIdentitySchema,
  max_lifecycle_entries: Positive,
  completed_item_ids: z.array(DigestItemIdSchema),
  rollup: StoryClustersRollupSchema.nullable().default(null),
  observed_at_utc: RecordedInstantSchema.optional(),
  reuse_draft: z.boolean().default(false),
});
export type RecordStoryClustersRequest = z.infer<typeof RecordStoryClustersRequest>;

export const RecordStoryClustersResult = z.discriminatedUnion("status", [
  z.strictObject({
    version: z.literal(ASSEMBLE_STORY_DAY_VERSION),
    status: z.enum(["written", "reused"]),
    state_rel_path: z.string().regex(/^raw\/story-clusters\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f-]+\.parquet$/),
    sha256: Sha256Schema,
  }),
  z.strictObject({
    version: z.literal(ASSEMBLE_STORY_DAY_VERSION),
    status: z.enum(["unchanged", "skipped"]),
    state_rel_path: z.null(),
    sha256: z.null(),
  }),
]);
export type RecordStoryClustersResult = z.infer<typeof RecordStoryClustersResult>;

export const DrawStoryPairsRequest = z.strictObject({
  ...windowShape, lower_threshold: z.number().min(0).max(1), run_id: RunIdSchema, attempt: Positive,
  gaps: z.array(z.strictObject({ interval: DrawSliceSchema, reference: Score })).max(2),
}).refine(uniqueWindow);
export type DrawStoryPairsRequest = z.infer<typeof DrawStoryPairsRequest>;
export const DrawStoryPairsResult = z.strictObject({
  version: z.literal(CLUSTER_VERSION), recipe: RecipeIdentity,
  pairs: z.array(z.strictObject({
    left: z.string(), right: z.string(), cosine: Score, headline: z.boolean(), score: Score,
    rescaled_score: Score.nullable().default(null), bucket: z.string(),
    slice_low: z.number(), slice_high: z.number(), slice_pairs_available: Count, slice_pairs_judged: Count,
    slice_rank: Count, deal_index: Count,
    decision_stratum: JudgeDecisionStratumSchema.nullable().default(null),
    stratum_eligible_count: Positive.nullable().default(null),
    stratum_sampled_count: Positive.nullable().default(null),
    stratum_sampling_probability: z.number().min(0).max(1).nullable().default(null),
  })),
  histogram: ScorePoolHistogram, sampling: DrawSamplingSchema,
  decision_strata: z.array(DrawStratumSummarySchema).length(JUDGE_DECISION_STRATA.length).nullable().default(null),
  slice_strata: z.array(DrawSliceStratumSchema).nullable().default(null),
  feedback_outcomes: z.array(z.string()), skips: z.array(Skip),
}).refine(result => validateDecisionStrataCells(
  result.sampling.slices.length,
  result.sampling.pair_budget,
  result.decision_strata,
  result.slice_strata,
));
export type DrawStoryPairsResult = z.infer<typeof DrawStoryPairsResult>;

export const ClusterErrorCode = z.enum([
  "HOST_FORBIDDEN", "ORIGIN_FORBIDDEN", "LEASE_FORBIDDEN", "INVALID_REQUEST", "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA", "INPUT_TIMEOUT", "NOT_FOUND", "METHOD_NOT_ALLOWED", "BUSY", "ENCODER_FAILED",
  "TOP_STORIES_FAILED", "RESPONSE_TOO_LARGE", "WORK_LIMIT",
]);
export type ClusterErrorCode = z.infer<typeof ClusterErrorCode>;
export const Refusal = z.strictObject({
  version: z.literal(CLUSTER_VERSION), status: z.literal("refused"), code: ClusterErrorCode,
});
export const Health = z.strictObject({
  version: z.literal(CLUSTER_VERSION), status: z.enum(["ready", "failed"]), pid: Positive, recipe: RecipeIdentity,
});
export { UtcInstant };
