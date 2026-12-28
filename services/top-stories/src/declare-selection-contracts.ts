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
import { DigestSectionIdSchema } from "@idhazh/common-contracts/schemas/digest-content-labels";

export const TOP_STORIES_CONTRACT_VERSION = "2026-12-28" as const;
export const TOP_STORIES_HEALTH_VERSION = "2026-12-05" as const;
export const TOP_STORIES_ALGORITHM = "centroid-cluster-and-watchlist" as const;
// Which selection rule picked the leads. It moves only when what gets picked changes.
export const TOP_STORIES_ALGORITHM_VERSION = "2026-12-28" as const;

const selectionContractMeta = {
  version: TOP_STORIES_CONTRACT_VERSION,
  readCompatibility: "current_only; selection payloads and policy evolve together",
  changelog: [
    {
      version: TOP_STORIES_CONTRACT_VERSION,
      change: "Score each lead 0 to 1 from five weighted parts, count newsrooms today and with the last earlier day, and return the watched subject each reason names.",
    },
    { version: "2026-12-08", change: "Use nullable section membership in Top stories selection." },
    { version: "2026-12-05", change: "Declare lead selection, attribution and refusal contracts." },
  ],
};

/** A share of the score, or the weight that sets how large that share can be. */
const ShareSchema = FiniteSchema.min(0).max(1);
/** How far five floating-point weights or terms may miss the total they make. */
const SCORE_SUM_TOLERANCE = 1e-9;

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
  section_id: DigestSectionIdSchema,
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
  newsrooms_today: PositiveCountSchema.describe("Newsrooms in today's group."),
  story_newsrooms: PositiveCountSchema.describe(
    "Newsrooms over today's group and the whole group on the last earlier day the story ran.",
  ),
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
  if (value.story_newsrooms < value.newsrooms_today) {
    ctx.addIssue({
      code: "custom",
      path: ["story_newsrooms"],
      message: "story_newsrooms cannot be below newsrooms_today",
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
  lead_max_yesterday: CountSchema.default(1),
  lead_reach_weight: ShareSchema.default(0.35),
  lead_today_weight: ShareSchema.default(0.25),
  lead_freshness_weight: ShareSchema.default(0.15),
  lead_article_weight: ShareSchema.default(0.15),
  lead_watched_weight: ShareSchema.default(0.1),
  lead_full_newsrooms: z.int().min(2).default(20),
  lead_multi_outlet_floor: z.int().min(2).default(3),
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
  const weights = value.lead_reach_weight + value.lead_today_weight + value.lead_freshness_weight
    + value.lead_article_weight + value.lead_watched_weight;
  if (Math.abs(weights - 1) > SCORE_SUM_TOLERANCE) {
    ctx.addIssue({
      code: "custom",
      path: ["lead_reach_weight"],
      message: "lead_reach_weight, lead_today_weight, lead_freshness_weight, lead_article_weight and lead_watched_weight must sum to 1",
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
  reason_subject: NonEmptySchema.nullable(),
  section_id: DigestSectionIdSchema,
  source_id: NonEmptySchema,
  score: ShareSchema,
  rank_score: FiniteSchema.nullable(),
  reach_term: ShareSchema,
  today_term: ShareSchema,
  freshness_term: ShareSchema,
  article_term: ShareSchema,
  watched_term: ShareSchema,
  also_covered_by: CountSchema.nullable(),
  faithful_outlets_today: PositiveCountSchema,
  newsrooms_today: PositiveCountSchema,
  story_newsrooms: PositiveCountSchema,
  age_hours: NonNegativeSchema.nullable().describe("Hours since the newest report in today's group."),
  freshness: ShareSchema,
  from_yesterday: z.boolean(),
  from_desk_fallback: z.boolean(),
  cluster_anchor_item_id: NonEmptySchema,
  primary_subject_id: NonEmptySchema.nullable(),
  matched_subjects: z.array(NonEmptySchema),
}).superRefine((value, ctx) => {
  const terms = value.reach_term + value.today_term + value.freshness_term + value.article_term + value.watched_term;
  if (Math.abs(terms - value.score) > SCORE_SUM_TOLERANCE) {
    ctx.addIssue({ code: "custom", path: ["score"], message: "score must be the sum of its five terms" });
  }
  if (value.story_newsrooms < value.newsrooms_today) {
    ctx.addIssue({ code: "custom", path: ["story_newsrooms"], message: "story_newsrooms cannot be below newsrooms_today" });
  }
});
export type SelectedTopStory = z.infer<typeof SelectedTopStorySchema>;

export const OmittedTopStorySchema = z.strictObject({
  item_id: NonEmptySchema,
  refusal: NonEmptySchema,
});
export type OmittedTopStory = z.infer<typeof OmittedTopStorySchema>;

export const TopStoriesStatsSchema = z.strictObject({
  items_in: CountSchema,
  eligible_items: CountSchema,
  candidate_count: CountSchema,
  selected_count: CountSchema,
  real_reason_count: CountSchema,
  from_yesterday_count: CountSchema,
  yesterday_overflow_count: CountSchema,
  under_leading_min: z.boolean(),
  eligible_multi_outlet_clusters: CountSchema,
  selected_multi_outlet_clusters: CountSchema,
  omitted_band_low: CountSchema,
  omitted_truncated: CountSchema,
  omitted_clock_not_feed: CountSchema,
  omitted_folded_into_cluster: CountSchema,
  omitted_degenerate_text: CountSchema,
  omitted_boilerplate_cluster: CountSchema,
  omitted_no_reason: CountSchema,
  omitted_desk_full: CountSchema,
  omitted_source_cap: CountSchema,
  omitted_cluster_cap: CountSchema,
  omitted_subject_cap: CountSchema,
  omitted_block_full: CountSchema,
  cutoff_score: FiniteSchema.nullable(),
  best_uncapped_omitted_score: FiniteSchema.nullable(),
  capped_above_cutoff_count: CountSchema,
  best_capped_score: FiniteSchema.nullable(),
}).superRefine((value, ctx) => {
  const eligibilityOmitted =
    value.omitted_band_low
    + value.omitted_truncated
    + value.omitted_clock_not_feed
    + value.omitted_folded_into_cluster
    + value.omitted_degenerate_text
    + value.omitted_boilerplate_cluster;
  if (value.items_in !== value.eligible_items + eligibilityOmitted) {
    ctx.addIssue({
      code: "custom",
      path: ["items_in"],
      message: "items_in must equal eligible_items plus all eligibility omission counts",
    });
  }
  if (value.eligible_items !== value.candidate_count + value.omitted_no_reason) {
    ctx.addIssue({
      code: "custom",
      path: ["eligible_items"],
      message: "eligible_items must equal candidate_count plus omitted_no_reason",
    });
  }
  if (value.selected_multi_outlet_clusters > value.eligible_multi_outlet_clusters) {
    ctx.addIssue({
      code: "custom",
      path: ["selected_multi_outlet_clusters"],
      message: "selected_multi_outlet_clusters cannot exceed eligible_multi_outlet_clusters",
    });
  }
  if (value.selected_multi_outlet_clusters > value.selected_count) {
    ctx.addIssue({
      code: "custom",
      path: ["selected_multi_outlet_clusters"],
      message: "selected_multi_outlet_clusters cannot exceed selected_count",
    });
  }
  if (value.yesterday_overflow_count > value.from_yesterday_count) {
    ctx.addIssue({
      code: "custom",
      path: ["yesterday_overflow_count"],
      message: "yesterday_overflow_count cannot exceed from_yesterday_count",
    });
  }
  if (value.from_yesterday_count > value.selected_count) {
    ctx.addIssue({
      code: "custom",
      path: ["from_yesterday_count"],
      message: "from_yesterday_count cannot exceed selected_count",
    });
  }
  if (value.real_reason_count > value.selected_count) {
    ctx.addIssue({
      code: "custom",
      path: ["real_reason_count"],
      message: "real_reason_count cannot exceed selected_count",
    });
  }
  if (value.under_leading_min && value.selected_count !== 0) {
    ctx.addIssue({
      code: "custom",
      path: ["selected_count"],
      message: "selected_count must be 0 when under_leading_min is true",
    });
  }
  if (value.under_leading_min && value.omitted_block_full !== 0) {
    ctx.addIssue({
      code: "custom",
      path: ["omitted_block_full"],
      message: "omitted_block_full must be 0 when under_leading_min is true",
    });
  }
  const diversityOmitted =
    value.omitted_desk_full
    + value.omitted_source_cap
    + value.omitted_cluster_cap
    + value.omitted_subject_cap;
  const capOmitted = diversityOmitted + value.omitted_block_full;
  if (!value.under_leading_min && value.candidate_count !== value.selected_count + capOmitted) {
    ctx.addIssue({
      code: "custom",
      path: ["candidate_count"],
      message: "candidate_count must equal selected_count plus all cap omission counts when under_leading_min is false",
    });
  }
  if (value.under_leading_min && capOmitted > value.candidate_count) {
    ctx.addIssue({
      code: "custom",
      path: ["candidate_count"],
      message: "cap omission counts cannot exceed candidate_count",
    });
  }
  if (value.capped_above_cutoff_count > diversityOmitted) {
    ctx.addIssue({
      code: "custom",
      path: ["capped_above_cutoff_count"],
      message: "capped_above_cutoff_count cannot exceed diversity cap omission counts",
    });
  }
  if (value.selected_count === 0) {
    if (value.cutoff_score !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["cutoff_score"],
        message: "cutoff_score must be null when selected_count is 0",
      });
    }
    if (value.best_uncapped_omitted_score !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["best_uncapped_omitted_score"],
        message: "best_uncapped_omitted_score must be null when selected_count is 0",
      });
    }
    if (value.capped_above_cutoff_count !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["capped_above_cutoff_count"],
        message: "capped_above_cutoff_count must be 0 when selected_count is 0",
      });
    }
    if (value.best_capped_score !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["best_capped_score"],
        message: "best_capped_score must be null when selected_count is 0",
      });
    }
  } else if (value.cutoff_score === null) {
    ctx.addIssue({
      code: "custom",
      path: ["cutoff_score"],
      message: "cutoff_score cannot be null when selected_count is positive",
    });
  }
  if (value.omitted_block_full === 0 && value.best_uncapped_omitted_score !== null) {
    ctx.addIssue({
      code: "custom",
      path: ["best_uncapped_omitted_score"],
      message: "best_uncapped_omitted_score must be null when omitted_block_full is 0",
    });
  }
  if (value.omitted_block_full > 0 && value.best_uncapped_omitted_score === null) {
    ctx.addIssue({
      code: "custom",
      path: ["best_uncapped_omitted_score"],
      message: "best_uncapped_omitted_score cannot be null when omitted_block_full is positive",
    });
  }
  if (value.capped_above_cutoff_count === 0) {
    if (value.best_capped_score !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["best_capped_score"],
        message: "best_capped_score must be null when capped_above_cutoff_count is 0",
      });
    }
  } else if (
    value.best_capped_score === null
    || value.cutoff_score === null
    || value.best_capped_score <= value.cutoff_score
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["best_capped_score"],
      message: "best_capped_score must exceed cutoff_score when capped_above_cutoff_count is positive",
    });
  }
});
export type TopStoriesStats = z.infer<typeof TopStoriesStatsSchema>;

export const SelectTopStoriesResponseSchema = z.strictObject({
  version: z.literal(TOP_STORIES_CONTRACT_VERSION),
  algorithm: z.literal(TOP_STORIES_ALGORITHM),
  algorithm_version: z.literal(TOP_STORIES_ALGORITHM_VERSION),
  date: AccountingDaySchema.describe("UTC digest calendar day in YYYY-MM-DD."),
  leads: z.array(SelectedTopStorySchema),
  omitted: z.array(OmittedTopStorySchema),
  stats: TopStoriesStatsSchema,
}).superRefine((value, ctx) => {
  if (value.stats.selected_count !== value.leads.length) {
    ctx.addIssue({
      code: "custom",
      path: ["stats", "selected_count"],
      message: "stats.selected_count must match leads length",
    });
  }
  const realCount = value.leads.filter(lead => !lead.from_desk_fallback).length;
  if (value.stats.real_reason_count !== realCount) {
    ctx.addIssue({
      code: "custom",
      path: ["stats", "real_reason_count"],
      message: "stats.real_reason_count must match non-fallback leads",
    });
  }
  const yesterdayCount = value.leads.filter(lead => lead.from_yesterday).length;
  if (value.stats.from_yesterday_count !== yesterdayCount) {
    ctx.addIssue({
      code: "custom",
      path: ["stats", "from_yesterday_count"],
      message: "stats.from_yesterday_count must match yesterday leads",
    });
  }
  if (value.leads.length > 0 && value.stats.cutoff_score !== value.leads[value.leads.length - 1]!.score) {
    ctx.addIssue({
      code: "custom",
      path: ["stats", "cutoff_score"],
      message: "stats.cutoff_score must match the last selected lead score",
    });
  }
}).meta(selectionContractMeta);
export type SelectTopStoriesResponse = z.infer<typeof SelectTopStoriesResponseSchema>;

export const TopStoriesHealthResponseSchema = z.strictObject({
  version: z.literal(TOP_STORIES_HEALTH_VERSION),
  status: z.literal("ok"),
  algorithm: z.literal(TOP_STORIES_ALGORITHM),
  algorithm_version: z.literal(TOP_STORIES_ALGORITHM_VERSION),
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
