/** Which Top stories API fields and provenance are stored in registered ledgers? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, DateStampSchema, DigestItemIdSchema,
  PositiveCountSchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema,
} from "@idhazh/common-contracts";
import {
  SelectedTopStorySchema, TopStoriesStatsSchema,
} from "../../../services/cluster-stories/src/declare-top-stories-client-contracts";

const lead = SelectedTopStorySchema.shape;
const stats = TopStoriesStatsSchema.shape;
const provenance = {
  version: SchemaVersionSchema,
  date: DateStampSchema,
  run_id: RunIdSchema,
  digest_revision: PositiveCountSchema,
  digest_sha256: Sha256Schema,
  assembly_git_sha: CommitShaSchema,
};
const selection = {
  algorithm: SlugSchema,
  algorithm_version: DateStampSchema,
  selection_config_sha256: Sha256Schema,
};
const leadShape = {
  ...provenance, ...selection,
  position: lead.position,
  leads_selected: PositiveCountSchema,
  item_id: DigestItemIdSchema,
  desk: SlugSchema.nullable(),
  source_id: SlugSchema,
  cluster_anchor_item_id: DigestItemIdSchema,
  score: lead.score,
  rank_score: lead.rank_score,
  shared_subject_term: lead.shared_subject_term,
  multi_outlet_term: lead.multi_outlet_term,
  also_covered_by: lead.also_covered_by,
  faithful_outlets_today: lead.faithful_outlets_today,
  freshness: lead.freshness,
  reason_kind: lead.reason_kind,
  from_yesterday: lead.from_yesterday,
  from_desk_fallback: lead.from_desk_fallback,
  rank_term: lead.rank_term.nullable(),
  age_hours: lead.age_hours,
  primary_subject_id: SlugSchema.nullable(),
};

export const SelectedTopStoryRowSchema = z.strictObject(leadShape);
export const HistoricalSelectedTopStoryRowSchema = z.strictObject({
  ...leadShape, desk: SlugSchema,
});
export const InitialSelectedTopStoryRowSchema = HistoricalSelectedTopStoryRowSchema.omit({
  rank_term: true, age_hours: true, primary_subject_id: true,
});

export const SelectionRunRowSchema = z.strictObject({
  ...provenance,
  selection_mode: z.enum(["api", "fallback-legacy"]),
  ...selection,
  items_in: stats.items_in,
  selected_count: stats.selected_count,
  real_reason_count: stats.real_reason_count,
  from_yesterday_count: stats.from_yesterday_count,
  under_leading_min: stats.under_leading_min,
  eligible_items: CountSchema.nullable(),
  candidate_count: CountSchema.nullable(),
  yesterday_overflow_count: CountSchema.nullable(),
  eligible_multi_outlet_clusters: CountSchema.nullable(),
  selected_multi_outlet_clusters: CountSchema.nullable(),
  omitted_band_low: CountSchema.nullable(),
  omitted_truncated: CountSchema.nullable(),
  omitted_clock_not_feed: CountSchema.nullable(),
  omitted_folded_into_cluster: CountSchema.nullable(),
  omitted_degenerate_text: CountSchema.nullable(),
  omitted_boilerplate_cluster: CountSchema.nullable(),
  omitted_no_reason: CountSchema.nullable(),
  omitted_desk_full: CountSchema.nullable(),
  omitted_source_cap: CountSchema.nullable(),
  omitted_cluster_cap: CountSchema.nullable(),
  omitted_subject_cap: CountSchema.nullable(),
  omitted_block_full: CountSchema.nullable(),
  cutoff_score: stats.cutoff_score,
  best_uncapped_omitted_score: stats.best_uncapped_omitted_score,
  capped_above_cutoff_count: CountSchema.nullable(),
  best_capped_score: stats.best_capped_score,
});

export const SELECTED_TOP_STORY_ROW_VERSION = "2026-12-08";
export const SELECTION_RUN_ROW_VERSION = "2026-12-05";
