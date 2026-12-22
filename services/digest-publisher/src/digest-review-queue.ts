/** Bind the native review artifact to the visual-label reader's existing wire fields. */
import { z } from "zod";
import {
  DateStampSchema, DigestItemIdSchema, Sha256Schema, TimestampSchema, UrlSchema,
} from "@idhazh/common-contracts";
import {
  VisualNoneReasonSchema, VisualStateSchema, VisualTypeSchema,
} from "@idhazh/common-contracts/schemas/visual-decision";

// This is the format of ReviewQueue in the independent visual-label reader.
const REVIEW_QUEUE_VERSION = "2026-10-27T11:32";
export const ReviewPopulationSchema = z.enum(["published", "rejected", "none"]);
const ReviewRowSchema = z.strictObject({
  item_id: DigestItemIdSchema,
  url_key: Sha256Schema,
  population: ReviewPopulationSchema,
  title: z.string().nullable(),
  source_url: UrlSchema,
  visual_state: VisualStateSchema,
  none_reason: VisualNoneReasonSchema.nullable(),
  rationale: z.string().nullable(),
  alt_text: z.string().nullable(),
  asset_relpath: z.templateLiteral(["assets/", DigestItemIdSchema, ".json"]).nullable(),
  visual_id: Sha256Schema,
  planned_type: VisualTypeSchema.nullable(),
  rendered_type: VisualTypeSchema.nullable(),
});

export const DigestReviewQueueSchema = z.strictObject({
  version: z.literal(REVIEW_QUEUE_VERSION).default(REVIEW_QUEUE_VERSION),
  date: DateStampSchema,
  built_at: TimestampSchema,
  budget_bytes: z.int().positive(),
  bytes_written: z.int().nonnegative(),
  census: z.array(z.strictObject({
    population: ReviewPopulationSchema,
    seen: z.int().nonnegative(),
    kept: z.int().nonnegative(),
  })),
  rows: z.array(ReviewRowSchema),
});

export type ReviewRow = z.output<typeof ReviewRowSchema>;
export type ReviewPopulation = z.output<typeof ReviewPopulationSchema>;
export type DigestReviewQueue = z.output<typeof DigestReviewQueueSchema>;
