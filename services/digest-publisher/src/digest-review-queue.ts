/** What the review contact sheet is built from: each population's census and its sampled rows. */
import { z } from "zod";
import {
  DateStampSchema, DigestItemIdSchema, Sha256Schema, UrlSchema,
} from "@idhazh/common-contracts";
import {
  VisualNoneReasonSchema, VisualStateSchema, VisualTypeSchema,
} from "@idhazh/common-contracts/schemas/visual-decision";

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
  planned_type: VisualTypeSchema.nullable(),
  rendered_type: VisualTypeSchema.nullable(),
});

export const DigestReviewQueueSchema = z.strictObject({
  date: DateStampSchema,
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
