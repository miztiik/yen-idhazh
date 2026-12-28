/** What the Voices page may read about each active source: reading, retirement, yield and ranking factor. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, FiniteSchema, PositiveCountSchema, RunIdSchema, SlugSchema, TimestampSchema, reject,
} from "./primitives";

export const SOURCE_HEALTH_VIEW_VERSION = "2026-12-24";

// Counted in code points, as a page renders them.
const text = (max: number) => z.string().min(1)
  .refine(value => Array.from(value).length <= max, `must hold at most ${max} characters`);
const Share = FiniteSchema.gt(0).max(1);

export const SourceAvailabilitySchema = z.enum(["answering", "failing", "resting", "never_asked", "unavailable"]);
export type SourceAvailability = z.infer<typeof SourceAvailabilitySchema>;

const offerCounts = { opportunities: CountSchema, publications: CountSchema, source_failures: CountSchema };
function withinOffers(value: { opportunities: number; publications: number; source_failures: number }, ctx: z.RefinementCtx) {
  if (value.publications > value.opportunities) reject(ctx, "publications cannot exceed opportunities");
  if (value.source_failures > value.opportunities) reject(ctx, "source_failures cannot exceed opportunities");
}

export const SourceDayYieldSchema = z.strictObject({ date: DateStampSchema, ...offerCounts }).superRefine(withinOffers);
export type SourceDayYield = z.infer<typeof SourceDayYieldSchema>;

// No field here can hold a feed address, an article address, a key or a diagnostic.
export const SourceHealthRowSchema = z.strictObject({
  source_id: SlugSchema,
  title: text(120),
  availability: SourceAvailabilitySchema,
  retired: z.boolean(),
  retired_on: DateStampSchema.nullable(),
  ...offerCounts,
  reliability: FiniteSchema.min(0).max(1).describe("Share of its authority the planner keeps when it ranks this source."),
  reliability_articles: CountSchema.describe("Article checks the share was measured over, one per run that saw the article; 0 means no discount."),
  recent_days: z.array(SourceDayYieldSchema),
  days_under_the_mark: CountSchema,
  retires_on: DateStampSchema.nullable(),
}).superRefine((row, ctx) => {
  withinOffers(row, ctx);
  if (row.retired !== (row.retired_on !== null)) reject(ctx, "retired_on is present exactly when retired is true");
});
export type SourceHealthRow = z.infer<typeof SourceHealthRowSchema>;

export const SourceHealthViewSchema = z.strictObject({
  version: z.literal(SOURCE_HEALTH_VIEW_VERSION),
  generated_at: TimestampSchema.describe("UTC instant of the publication that wrote this view."),
  run_id: RunIdSchema,
  headline_sentence: text(200),
  reliability_floor: Share,
  reliability_window_days: PositiveCountSchema,
  min_complete_days: PositiveCountSchema,
  complete_dates: CountSchema,
  yield_readable: z.boolean(),
  first_date: DateStampSchema.nullable(),
  last_date: DateStampSchema.nullable(),
  yield_alarm_point: Share,
  yield_alarm_min_decisions: PositiveCountSchema,
  dwell_days: PositiveCountSchema,
  auto_retire: z.boolean(),
  dwell_dates: z.array(DateStampSchema),
  sources: z.array(SourceHealthRowSchema),
}).superRefine((view, ctx) => {
  if (view.yield_readable !== (view.complete_dates >= view.min_complete_days)) {
    reject(ctx, "yield_readable must equal complete_dates >= min_complete_days");
  }
  if (view.complete_dates > view.min_complete_days) reject(ctx, "the census reads at most min_complete_days dates");
  const empty = view.complete_dates === 0;
  if ((view.first_date === null) !== empty || (view.last_date === null) !== empty) {
    reject(ctx, "census bounds are present exactly when the census covered a date");
  }
  if (view.first_date !== null && view.last_date !== null && view.first_date > view.last_date) {
    reject(ctx, "first_date cannot be after last_date");
  }
  const ids = view.sources.map(row => row.source_id);
  if (ids.some((id, index) => index > 0 && ids[index - 1]! >= id)) reject(ctx, "sources must be distinct and ordered by id");
  for (const row of view.sources) {
    if (row.reliability < view.reliability_floor) reject(ctx, `${row.source_id} is below reliability_floor`);
    if (row.reliability_articles === 0 && row.reliability !== 1) reject(ctx, `${row.source_id} has no evidence, so it keeps 1.0`);
  }
}).meta({
  version: SOURCE_HEALTH_VIEW_VERSION,
  changelog: [
    { version: SOURCE_HEALTH_VIEW_VERSION, change: "Read the planner's history; drop robots permission; factor is the article pass rate." },
  ],
  readCompatibility: "Every publication rewrites the view; the page reads an older one field by field.",
});
export type SourceHealthView = z.infer<typeof SourceHealthViewSchema>;
