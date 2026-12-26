/** Which fields does one stored selected-top-stories ledger row hold? */
import { z } from "zod";
import {
  CountSchema, DigestItemIdSchema, FiniteSchema, NonNegativeSchema, PositiveCountSchema, SlugSchema,
} from "./primitives";
import { topStoriesRowProvenance, topStoriesRowSelection } from "./top-stories-row-provenance.schema";

const LeadReasonKindSchema = z.enum([
  "multi-outlet-cluster",
  "shared-subject",
  "watchlist",
  "carried-by",
  "desk-fallback",
]);

// The cells repeat the Top stories API's lead cells on purpose: a stored row changes only with its own stamp.
const leadShape = {
  ...topStoriesRowProvenance, ...topStoriesRowSelection,
  position: PositiveCountSchema,
  leads_selected: PositiveCountSchema,
  item_id: DigestItemIdSchema,
  desk: SlugSchema.nullable(),
  source_id: SlugSchema,
  cluster_anchor_item_id: DigestItemIdSchema,
  score: FiniteSchema,
  rank_score: FiniteSchema.nullable(),
  shared_subject_term: NonNegativeSchema,
  multi_outlet_term: NonNegativeSchema,
  also_covered_by: CountSchema.nullable(),
  faithful_outlets_today: PositiveCountSchema,
  freshness: FiniteSchema.min(0).max(1),
  reason_kind: LeadReasonKindSchema,
  from_yesterday: z.boolean(),
  from_desk_fallback: z.boolean(),
  rank_term: FiniteSchema.nullable(),
  age_hours: NonNegativeSchema.nullable(),
  primary_subject_id: SlugSchema.nullable(),
};

export const SelectedTopStoryRowSchema = z.strictObject(leadShape);
export type SelectedTopStoryRow = z.infer<typeof SelectedTopStoryRowSchema>;
export const HistoricalSelectedTopStoryRowSchema = z.strictObject({
  ...leadShape, desk: SlugSchema,
});
export const InitialSelectedTopStoryRowSchema = HistoricalSelectedTopStoryRowSchema.omit({
  rank_term: true, age_hours: true, primary_subject_id: true,
});

export const SELECTED_TOP_STORY_ROW_VERSION = "2026-12-08";
export const SelectedTopStoryRowContract = {
  schemaVersion: SELECTED_TOP_STORY_ROW_VERSION, schema: SelectedTopStoryRowSchema,
} as const;
