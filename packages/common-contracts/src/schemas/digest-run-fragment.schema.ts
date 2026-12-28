/** What one run of a date published, before it is folded into the stored day. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, DigestItemIdSchema, RunIdSchema, SchemaVersionSchema,
  SlugSchema, TimestampSchema, reject,
} from "./primitives";
import { DigestEmbeddingsSchema, DigestItemSchema } from "./digest-day.schema";

export const DIGEST_RUN_FRAGMENT_VERSION = "2026-12-28";

const VerticalPlanSchema = z.preprocess(value => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, "live_feeds") || Object.hasOwn(record, "eligible_feeds")) return value;
  const { live_feeds, ...rest } = record;
  return { ...rest, eligible_feeds: live_feeds };
}, z.strictObject({
  id: SlugSchema,
  considered: CountSchema,
  planned: CountSchema,
  eligible_feeds: CountSchema,
  feed_floor: CountSchema.nullable().default(null),
  below_feed_floor: z.boolean().default(false),
  too_old: CountSchema.default(0),
}).superRefine((value, ctx) => {
  if (value.planned > value.considered) {
    reject(ctx, "a vertical cannot plan more items than it considered", ["planned"]);
  }
  if (value.too_old > value.considered) {
    reject(ctx, "a vertical cannot drop more items than it considered", ["too_old"]);
  }
  if (value.below_feed_floor && value.planned > 0) {
    reject(ctx, "a vertical under its feed floor plans nothing", ["planned"]);
  }
}));

const changelog = [
  { version: "2026-12-28", change: "Embedded DigestItem carries newsrooms_previous_day and story_newsrooms, null until the day is grouped." },
  { version: "2026-12-08", change: "Preserve sealed content labels and allow absent legacy statistics." },
  { version: "2026-12-03", change: "Use observed source form and omit publisher kind on new fragment items." },
  { version: "2026-11-28", change: "Embedded DigestItem carries optional article_kind, sentiment, and stances." },
  { version: "2026-11-15", change: "Earlier changes are in this file's git history." },
];

export const DigestRunFragmentSchema = z.strictObject({
  version: SchemaVersionSchema.default(DIGEST_RUN_FRAGMENT_VERSION),
  date: DateStampSchema,
  run_id: RunIdSchema,
  completed_at: TimestampSchema,
  items: z.array(DigestItemSchema),
  verticals: z.array(VerticalPlanSchema).nullable().default(null),
  items_planned: CountSchema,
  failed_item_ids: z.array(DigestItemIdSchema).default([]),
  embeddings: DigestEmbeddingsSchema.nullable().default(null),
}).meta({
  version: DIGEST_RUN_FRAGMENT_VERSION,
  changelog,
  readCompatibility: "historical confidence and source provenance remain readable; legacy vertical plans rename live_feeds to eligible_feeds; absent verticals, failed_item_ids, and embeddings retain their historical defaults; absent newsrooms_previous_day and story_newsrooms default to null",
});

export type DigestRunFragment = z.infer<typeof DigestRunFragmentSchema>;
