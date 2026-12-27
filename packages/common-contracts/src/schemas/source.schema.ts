/** Which configured feed facts govern access and numeric authority without article classifications? */
import { z } from "zod";
import { DateStampSchema, FiniteSchema, NonEmptySchema, PositiveCountSchema, SlugSchema, UrlSchema } from "./primitives";
import { FEED_INGEST_CANDIDATE_VERSION } from "../version";

export const PublisherIdSchema = SlugSchema;
export const LifecycleStatusSchema = z.enum(["draft", "active", "retired"]);
export const LifecycleSchema = z.object({
  status: LifecycleStatusSchema, retired_on: DateStampSchema.nullable(),
}).refine(value => (value.status === "retired") === (value.retired_on !== null), {
  message: "retired_on must be present only for retired entries",
});
const ConfiguredUrlSchema = UrlSchema.refine(value => {
  try { const url = new URL(value); return !url.username && !url.password; }
  catch { return false; }
}, { message: "configured feed URL must be valid and contain no credentials" });
export const SourceConfigSchema = LifecycleSchema.safeExtend({
  id: SlugSchema, url: ConfiguredUrlSchema, title: NonEmptySchema,
  weight: FiniteSchema.min(0).max(1), tier: PositiveCountSchema,
  added_on: DateStampSchema.nullable().default(null),
  publisher_id: SlugSchema.nullable().default(null),
  retirement_reason: z.string().min(1).nullable().default(null).refine(
    value => value === null || (value.trim().length > 0 && value === value.toLowerCase()),
    "feed retirement_reason must be nonempty lowercase text",
  ),
}).superRefine((source, ctx) => {
  if (source.retirement_reason !== null && source.status !== "retired") {
    ctx.addIssue({
      code: "custom", path: ["retirement_reason"],
      message: "retirement_reason is only meaningful on a retired feed",
    });
  }
  if (source.status === "retired" && source.added_on !== null && source.retirement_reason === null) {
    ctx.addIssue({
      code: "custom", path: ["retirement_reason"],
      message: "a newly retired feed needs retirement_reason",
    });
  }
  if (source.retired_on !== null && source.added_on !== null && source.retired_on < source.added_on) {
    ctx.addIssue({
      code: "custom", path: ["retired_on"], message: "retired_on cannot precede added_on",
    });
  }
});
// The part of a sources file every writer and reader shares; the authored catalog adds retired feeds and publishers.
export const SourcesFileSchema = z.object({ feeds: z.array(SourceConfigSchema) });
export const SourceSnapshotSchema = z.strictObject({
  feed_id: SlugSchema, publisher_id: PublisherIdSchema.nullable().default(null),
  feed_url: UrlSchema, title: NonEmptySchema, status: LifecycleStatusSchema,
  weight: FiniteSchema.min(0).max(1),
}).meta({
  version: FEED_INGEST_CANDIDATE_VERSION,
  changelog: [
    { version: FEED_INGEST_CANDIDATE_VERSION, change: "Use configured feed weight without planner tier classifications or multipliers." },
  ],
});
export type SourceSnapshot = z.infer<typeof SourceSnapshotSchema>;
