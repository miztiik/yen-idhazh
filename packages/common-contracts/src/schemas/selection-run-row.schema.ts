/** Which fields does one stored selection-runs ledger row hold? */
import { z } from "zod";
import { CountSchema, FiniteSchema } from "./primitives";
import { topStoriesRowProvenance, topStoriesRowSelection } from "./top-stories-row-provenance.schema";

// The count and score cells repeat the Top stories API's stats cells on purpose: a stored row changes only with its own stamp.
export const SelectionRunRowSchema = z.strictObject({
  ...topStoriesRowProvenance,
  selection_mode: z.enum(["api", "fallback-legacy"]),
  ...topStoriesRowSelection,
  items_in: CountSchema,
  selected_count: CountSchema,
  real_reason_count: CountSchema,
  from_yesterday_count: CountSchema,
  under_leading_min: z.boolean(),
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
  cutoff_score: FiniteSchema.nullable(),
  best_uncapped_omitted_score: FiniteSchema.nullable(),
  capped_above_cutoff_count: CountSchema.nullable(),
  best_capped_score: FiniteSchema.nullable(),
});
export type SelectionRunRow = z.infer<typeof SelectionRunRowSchema>;

export const SELECTION_RUN_ROW_VERSION = "2026-12-05";
export const SelectionRunRowContract = {
  schemaVersion: SELECTION_RUN_ROW_VERSION, schema: SelectionRunRowSchema,
} as const;
