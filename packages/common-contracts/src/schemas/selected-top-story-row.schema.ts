/** Which fields does one stored selected-top-stories ledger row hold, under each layout written so far? */
import { z } from "zod";
import {
  CountSchema, DigestItemIdSchema, FiniteSchema, NonNegativeSchema, PositiveCountSchema, SlugSchema, reject,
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
const sharedShape = {
  ...topStoriesRowProvenance, ...topStoriesRowSelection,
  position: PositiveCountSchema,
  leads_selected: PositiveCountSchema,
  item_id: DigestItemIdSchema,
  desk: SlugSchema.nullable(),
  source_id: SlugSchema,
  cluster_anchor_item_id: DigestItemIdSchema,
  score: FiniteSchema,
  rank_score: FiniteSchema.nullable(),
  also_covered_by: CountSchema.nullable(),
  faithful_outlets_today: PositiveCountSchema,
  freshness: FiniteSchema.min(0).max(1),
  reason_kind: LeadReasonKindSchema,
  from_yesterday: z.boolean(),
  from_desk_fallback: z.boolean(),
};

const TermSchema = FiniteSchema.min(0).max(1).nullable().default(null);
const currentShape = {
  ...sharedShape,
  reach_term: TermSchema,
  today_term: TermSchema,
  freshness_term: TermSchema,
  article_term: TermSchema,
  watched_term: TermSchema,
  newsrooms_today: PositiveCountSchema.nullable().default(null),
  story_newsrooms: PositiveCountSchema.nullable().default(null),
  age_hours: NonNegativeSchema.nullable().default(null),
  primary_subject_id: SlugSchema.nullable().default(null),
  // Only rows scored before the 0-to-1 score hold these, so a period holding both generations packs as one file.
  rank_term: FiniteSchema.nullable().default(null),
  shared_subject_term: NonNegativeSchema.nullable().default(null),
  multi_outlet_term: NonNegativeSchema.nullable().default(null),
};
const ADDED_CELLS = [
  "reach_term", "today_term", "freshness_term", "article_term", "watched_term", "newsrooms_today", "story_newsrooms",
] as const;
const RETIRED_CELLS = ["rank_term", "shared_subject_term", "multi_outlet_term"] as const;

const currentCells = z.strictObject(currentShape);
type CurrentCells = z.infer<typeof currentCells>;
type CellsSomeLayoutLacks =
  (typeof ADDED_CELLS)[number] | (typeof RETIRED_CELLS)[number] | "age_hours" | "primary_subject_id";
/** A row read from an older layout lacks the cells that layout never had. */
export type SelectedTopStoryRow =
  Omit<CurrentCells, CellsSomeLayoutLacks> & Partial<Pick<CurrentCells, CellsSomeLayoutLacks>>;

export const SELECTED_TOP_STORY_ROW_VERSION = "2026-12-28";
export const SelectedTopStoryRowSchema = currentCells.superRefine((row, ctx) => {
  if (row.version !== SELECTED_TOP_STORY_ROW_VERSION) return;
  for (const cell of ADDED_CELLS) {
    if (row[cell] === null) reject(ctx, `a current row must hold ${cell}`, [cell]);
  }
  for (const cell of RETIRED_CELLS) {
    if (row[cell] !== null) reject(ctx, `a current row holds no ${cell}`, [cell]);
  }
  if (row.score < 0 || row.score > 1) reject(ctx, "a current score runs from 0 to 1", ["score"]);
}).meta({
  version: SELECTED_TOP_STORY_ROW_VERSION,
  changelog: [
    {
      version: SELECTED_TOP_STORY_ROW_VERSION,
      change: "Replace the weighted-sum parts with five score terms from 0 to 1 and add two newsroom counts.",
      why: "A lead's score runs from 0 to 1 and says which part earned it.",
    },
    { version: "2026-12-08", change: "Let desk be null.", why: "Current items carry sections, not desks." },
    { version: "2026-12-05", change: "Declare one row per selected lead.", why: "The console reads why leads won." },
  ],
});
export const SelectedTopStoryRowContract = {
  schemaVersion: SELECTED_TOP_STORY_ROW_VERSION, schema: SelectedTopStoryRowSchema,
} as const;

/** The layout written while a lead's score was an unbounded weighted sum. */
export const WeightedSumSelectedTopStoryRowSchema = z.strictObject({
  ...sharedShape,
  shared_subject_term: NonNegativeSchema,
  multi_outlet_term: NonNegativeSchema,
  rank_term: FiniteSchema.nullable(),
  age_hours: NonNegativeSchema.nullable(),
  primary_subject_id: SlugSchema.nullable(),
});
export const HistoricalSelectedTopStoryRowSchema = WeightedSumSelectedTopStoryRowSchema.extend({ desk: SlugSchema });
export const InitialSelectedTopStoryRowSchema = HistoricalSelectedTopStoryRowSchema.omit({
  rank_term: true, age_hours: true, primary_subject_id: true,
});

/** Every stored layout a reader opens, current first; writers use only the current contract. */
export const SelectedTopStoryRowReadContracts: { schema: z.ZodType<SelectedTopStoryRow>; schemaVersion: string }[] = [
  SelectedTopStoryRowContract,
  { schema: WeightedSumSelectedTopStoryRowSchema, schemaVersion: "2026-12-08" },
  { schema: HistoricalSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
  { schema: InitialSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
];
