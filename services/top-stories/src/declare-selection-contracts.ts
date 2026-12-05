/** Which strict request, response and health payloads govern Top stories selection? */
import { z } from "zod";
import {
  AccountingDaySchema,
  CountSchema,
  FiniteSchema,
  NonEmptySchema,
  NonNegativeSchema,
  PositiveCountSchema,
  PositiveSchema,
  RecordedInstantSchema,
} from "@idhazh/common-contracts";

export const TOP_STORIES_CONTRACT_VERSION = "2026-12-05" as const;
export const TOP_STORIES_ALGORITHM = "centroid-cluster-and-watchlist" as const;

const selectionContractMeta = {
  version: TOP_STORIES_CONTRACT_VERSION,
  readCompatibility: "current_only; selection payloads and policy evolve together",
  changelog: [
    { version: TOP_STORIES_CONTRACT_VERSION, change: "Declare Top stories selection request, response and health contracts." },
  ],
};

export const LeadTimeSourceSchema = z.enum(["feed", "first_seen", "unknown"]);
export const LeadConfidenceBandSchema = z.enum(["high", "medium", "low"]);
export const LeadReasonKindSchema = z.enum([
  "multi-outlet-cluster",
  "shared-subject",
  "watchlist",
  "carried-by",
  "desk-fallback",
]);
export type LeadReasonKind = z.infer<typeof LeadReasonKindSchema>;

export const TopStoryCandidateItemSchema = z.strictObject({
  item_id: NonEmptySchema,
  vertical: NonEmptySchema,
  desk: NonEmptySchema.nullable(),
  title: z.string(),
  summary_has_readable_text: z.boolean(),
  source_id: NonEmptySchema,
  source_name: NonEmptySchema,
  published_at: RecordedInstantSchema.nullable().describe("Item publication instant in UTC."),
  time_source: LeadTimeSourceSchema.nullable(),
  band: LeadConfidenceBandSchema,
  truncated: z.boolean(),
  rank_score: FiniteSchema.nullable(),
  carried_by: CountSchema.nullable(),
  same_story_as: NonEmptySchema.nullable(),
});
export type TopStoryCandidateItem = z.infer<typeof TopStoryCandidateItemSchema>;

export const StoryClusterSignalSchema = z.strictObject({
  anchor_item_id: NonEmptySchema,
  member_item_ids: z.array(NonEmptySchema).min(1),
  faithful_outlets_today: PositiveCountSchema,
  total_outlets_today: PositiveCountSchema,
  earlier_outlets_36h: CountSchema,
  centroid_mean_cosine: FiniteSchema.min(-1.001).max(1.001).nullable(),
  centroid_min_cosine: FiniteSchema.min(-1.001).max(1.001).nullable(),
  unique_summary_count: PositiveCountSchema,
  median_summary_words: CountSchema,
}).superRefine((value, ctx) => {
  if (value.faithful_outlets_today > value.total_outlets_today) {
    ctx.addIssue({
      code: "custom",
      path: ["faithful_outlets_today"],
      message: "faithful_outlets_today cannot exceed total_outlets_today",
    });
  }
  if (new Set(value.member_item_ids).size !== value.member_item_ids.length) {
    ctx.addIssue({
      code: "custom",
      path: ["member_item_ids"],
      message: "member_item_ids must not repeat an item",
    });
  }
  if (!value.member_item_ids.includes(value.anchor_item_id)) {
    ctx.addIssue({
      code: "custom",
      path: ["anchor_item_id"],
      message: "anchor_item_id must belong to member_item_ids",
    });
  }
});
export type StoryClusterSignal = z.infer<typeof StoryClusterSignalSchema>;

export const WatchlistEntrySchema = z.strictObject({
  id: NonEmptySchema,
  display_name: NonEmptySchema,
  terms: z.array(z.string()),
});
export type WatchlistEntry = z.infer<typeof WatchlistEntrySchema>;

export const TopStoriesPolicySchema = z.strictObject({
  leading_stories: z.int().min(1).default(5),
  leading_per_desk: z.int().min(1).default(2),
  leading_min: z.int().min(1).default(3),
  lead_cluster_floor: z.int().min(2).default(3),
  lead_shared_subject_weight: NonNegativeSchema.default(0.2),
  lead_max_yesterday: CountSchema.default(1),
  lead_rank_weight: NonNegativeSchema.default(1.0),
  lead_multi_outlet_floor: z.int().min(2).default(3),
  lead_multi_outlet_weight: NonNegativeSchema.default(0.0),
  lead_multi_outlet_cap: NonNegativeSchema.default(1.5),
  lead_cluster_min_summary_words: CountSchema.default(10),
  freshness_offset_hours: NonNegativeSchema.default(6.0),
  freshness_scale_hours: PositiveSchema.default(24.0),
  freshness_decay_at_scale: FiniteSchema.gt(0).max(1).default(0.5),
}).superRefine((value, ctx) => {
  if (value.leading_min > value.leading_stories) {
    ctx.addIssue({
      code: "custom",
      path: ["leading_min"],
      message: "leading_min cannot exceed leading_stories",
    });
  }
  if (value.leading_per_desk > value.leading_stories) {
    ctx.addIssue({
      code: "custom",
      path: ["leading_per_desk"],
      message: "leading_per_desk cannot exceed leading_stories",
    });
  }
});
export type TopStoriesPolicy = z.infer<typeof TopStoriesPolicySchema>;

export const SelectTopStoriesRequestSchema = z.strictObject({
  date: AccountingDaySchema.describe("UTC digest calendar day in YYYY-MM-DD."),
  now: RecordedInstantSchema.describe("Selection clock instant in UTC."),
  items: z.array(TopStoryCandidateItemSchema),
  story_clusters: z.array(StoryClusterSignalSchema),
  watchlist: z.array(WatchlistEntrySchema),
  desk_names: z.record(NonEmptySchema, NonEmptySchema),
  policy: TopStoriesPolicySchema,
}).superRefine((value, ctx) => {
  const seenItems = new Set<string>();
  for (let index = 0; index < value.items.length; index++) {
    const itemId = value.items[index]!.item_id;
    if (seenItems.has(itemId)) {
      ctx.addIssue({
        code: "custom",
        path: ["items", index, "item_id"],
        message: "items must not repeat item_id",
      });
    }
    seenItems.add(itemId);
  }
  const seenAnchors = new Set<string>();
  for (let index = 0; index < value.story_clusters.length; index++) {
    const anchorId = value.story_clusters[index]!.anchor_item_id;
    if (seenAnchors.has(anchorId)) {
      ctx.addIssue({
        code: "custom",
        path: ["story_clusters", index, "anchor_item_id"],
        message: "story_clusters must not repeat anchor_item_id",
      });
    }
    seenAnchors.add(anchorId);
  }
  const seenEntities = new Set<string>();
  for (let index = 0; index < value.watchlist.length; index++) {
    const entityId = value.watchlist[index]!.id;
    if (seenEntities.has(entityId)) {
      ctx.addIssue({
        code: "custom",
        path: ["watchlist", index, "id"],
        message: "watchlist must not repeat entity id",
      });
    }
    seenEntities.add(entityId);
  }
}).meta(selectionContractMeta);
export type SelectTopStoriesRequest = z.infer<typeof SelectTopStoriesRequestSchema>;
export type SelectTopStoriesRequestInput = z.input<typeof SelectTopStoriesRequestSchema>;

export const SelectedTopStorySchema = z.strictObject({
  position: PositiveCountSchema,
  item_id: NonEmptySchema,
  reason: NonEmptySchema,
  reason_kind: LeadReasonKindSchema,
  desk: NonEmptySchema,
  source_id: NonEmptySchema,
  score: FiniteSchema,
  rank_score: FiniteSchema.nullable(),
  shared_subject_term: NonNegativeSchema,
  multi_outlet_term: NonNegativeSchema,
  also_covered_by: CountSchema.nullable(),
  faithful_outlets_today: PositiveCountSchema,
  freshness: FiniteSchema.min(0).max(1),
  from_yesterday: z.boolean(),
  from_desk_fallback: z.boolean(),
  cluster_anchor_item_id: NonEmptySchema,
  matched_subjects: z.array(NonEmptySchema),
});
export type SelectedTopStory = z.infer<typeof SelectedTopStorySchema>;

export const OmittedTopStorySchema = z.strictObject({
  item_id: NonEmptySchema,
  refusal: NonEmptySchema,
});
export type OmittedTopStory = z.infer<typeof OmittedTopStorySchema>;

export const TopStoriesStatsSchema = z.strictObject({
  candidate_count: CountSchema,
  selected_count: CountSchema,
  real_reason_count: CountSchema,
  from_yesterday_count: CountSchema,
  under_leading_min: z.boolean(),
});
export type TopStoriesStats = z.infer<typeof TopStoriesStatsSchema>;

export const SelectTopStoriesResponseSchema = z.strictObject({
  version: z.literal(TOP_STORIES_CONTRACT_VERSION),
  algorithm: z.literal(TOP_STORIES_ALGORITHM),
  algorithm_version: z.literal(TOP_STORIES_CONTRACT_VERSION),
  date: AccountingDaySchema.describe("UTC digest calendar day in YYYY-MM-DD."),
  leads: z.array(SelectedTopStorySchema),
  omitted: z.array(OmittedTopStorySchema),
  stats: TopStoriesStatsSchema,
}).meta(selectionContractMeta);
export type SelectTopStoriesResponse = z.infer<typeof SelectTopStoriesResponseSchema>;

export const TopStoriesHealthResponseSchema = z.strictObject({
  version: z.literal(TOP_STORIES_CONTRACT_VERSION),
  status: z.literal("ok"),
  algorithm: z.literal(TOP_STORIES_ALGORITHM),
  algorithm_version: z.literal(TOP_STORIES_CONTRACT_VERSION),
  limits: z.strictObject({
    max_request_bytes: PositiveCountSchema,
    max_items: PositiveCountSchema,
    max_clusters: PositiveCountSchema,
    body_read_timeout_ms: PositiveCountSchema,
  }),
}).meta(selectionContractMeta);
export type TopStoriesHealthResponse = z.infer<typeof TopStoriesHealthResponseSchema>;

export function exportTopStoriesJsonSchemas() {
  return {
    select_top_stories_request: z.toJSONSchema(SelectTopStoriesRequestSchema),
    select_top_stories_response: z.toJSONSchema(SelectTopStoriesResponseSchema),
    top_stories_health_response: z.toJSONSchema(TopStoriesHealthResponseSchema),
  };
}
