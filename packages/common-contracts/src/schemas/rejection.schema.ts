/** Validate one transient terminal exclusion before reducing it to body-free grouped counts. */
import { z } from "zod";
import {
  CandidateIdSchema, CountSchema, DateStampSchema, NonEmptySchema, NonNegativeSchema, PositiveCountSchema, PositiveSchema,
  RejectionStageSchema, Sha256Schema, SlugSchema, TimestampSchema, UrlSchema, checkUrlIdentity, reject,
} from "./primitives";
import { ArticleFetchEvidenceSchema, HarvestDiagnosticsSchema } from "./harvest-diagnostics.schema";
import { PlannerItemFailureCodeSchema } from "./planner-item-failure.schema";
import { ArticleContentEvidenceSchema } from "./content-filter-evidence.schema";
import { ArticleConcealedTextEvidenceSchema } from "./concealed-text-evidence.schema";
import { TraceIdSchema } from "./operation-metadata.schema";

export const DropReasonSchema = z.enum([
  "SOURCE_INACTIVE", "FETCH_FAILED", "FETCH_FAILED_HTTP", "FETCH_TIMEOUT", "EXTRACT_FAILED", "EXTRACT_EMPTY",
  "ALREADY_PUBLISHED", "SETTLED_FAILURE", "SELECTED_BY_ANOTHER_RUN", "BLOCKED_URL_MARKER", "PAYWALL_OR_BLOCKED", "FEED_PARSE_FAILED",
  "FEED_EMPTY", "MISSING_REQUIRED_FIELDS", "CATEGORY_EXCLUDED",
  "MEDIA_CONTENT", "PRESS_RELEASE", "LINK_HEAVY", "CONCEALED_TEXT",
  "REJECTED_SCREENING_MIN_WORDS", "REJECTED_SCREENING_AGE_CEILING",
  "REJECTED_DUPLICATE_CANONICAL_CARRIER",
  "REJECTED_GLOBAL_CAPACITY_REACHED",
]);
export type DropReason = z.infer<typeof DropReasonSchema>;
export const RetainedRejectionReasonSchema = z.string().min(1).max(128)
  .regex(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/, "Retained rejection reason must be an uppercase underscore-delimited code");
export type RetainedRejectionReason = z.infer<typeof RetainedRejectionReasonSchema>;
export const SourceArticleRefusalReasonSchema = DropReasonSchema.extract([
  "FETCH_FAILED", "FETCH_FAILED_HTTP", "EXTRACT_FAILED", "EXTRACT_EMPTY", "MISSING_REQUIRED_FIELDS",
  "PAYWALL_OR_BLOCKED", "REJECTED_SCREENING_MIN_WORDS",
]);
export type RejectionStage = z.infer<typeof RejectionStageSchema>;
export const HarvestArticleFailureReasonSchema = DropReasonSchema.extract([
  "FETCH_FAILED", "FETCH_FAILED_HTTP", "FETCH_TIMEOUT", "EXTRACT_FAILED", "EXTRACT_EMPTY",
]);
export const RejectionDetailsSchema = z.strictObject({
  ...ArticleFetchEvidenceSchema.shape, timeout_ms: PositiveSchema.nullable().default(null),
  words_found: CountSchema.nullable().default(null), words_required: PositiveCountSchema.nullable().default(null),
  age_hours: NonNegativeSchema.nullable().default(null), max_age_hours: PositiveSchema.nullable().default(null),
  matched_url_key: Sha256Schema.nullable().default(null), published_on: DateStampSchema.nullable().default(null),
  failure_code: PlannerItemFailureCodeSchema.nullable().default(null), matched_url_marker: NonEmptySchema.nullable().default(null),
  history_window_days: PositiveCountSchema.nullable().default(null), diagnostics: HarvestDiagnosticsSchema.nullable().default(null),
  media_match: z.enum(["enclosure", "url"]).nullable().default(null),
  matched_media_type_prefix: NonEmptySchema.nullable().default(null),
  content_evidence: ArticleContentEvidenceSchema.nullable().default(null),
  concealed_text_evidence: ArticleConcealedTextEvidenceSchema.nullable().default(null),
  sample_chars_limit: PositiveCountSchema.nullable().default(null),
  max_link_density: z.number().finite().min(0).max(1).nullable().default(null),
  max_list_items: CountSchema.nullable().default(null),
  list_word_limit: PositiveCountSchema.nullable().default(null),
});
export const REASON_STAGES: Readonly<Record<DropReason, readonly RejectionStage[]>> = {
  SOURCE_INACTIVE: ["harvest-feeds"], FETCH_FAILED: ["harvest-feeds"], FETCH_FAILED_HTTP: ["harvest-feeds"],
  FETCH_TIMEOUT: ["harvest-feeds"], EXTRACT_FAILED: ["harvest-feeds"], EXTRACT_EMPTY: ["harvest-feeds"],
  FEED_PARSE_FAILED: ["harvest-feeds"], FEED_EMPTY: ["harvest-feeds"], MISSING_REQUIRED_FIELDS: ["harvest-feeds"],
  ALREADY_PUBLISHED: ["harvest-feeds", "screen-article-candidates"],
  SELECTED_BY_ANOTHER_RUN: ["harvest-feeds", "screen-article-candidates"],
  SETTLED_FAILURE: ["harvest-feeds", "screen-article-candidates"], BLOCKED_URL_MARKER: ["harvest-feeds", "screen-article-candidates"],
  PAYWALL_OR_BLOCKED: ["screen-article-candidates"], CATEGORY_EXCLUDED: ["screen-article-candidates"],
  MEDIA_CONTENT: ["harvest-feeds", "screen-article-candidates"],
  PRESS_RELEASE: ["screen-article-candidates"], LINK_HEAVY: ["screen-article-candidates"],
  CONCEALED_TEXT: ["screen-article-candidates"],
  REJECTED_SCREENING_MIN_WORDS: ["screen-article-candidates"],
  REJECTED_SCREENING_AGE_CEILING: ["harvest-feeds", "screen-article-candidates"],
  REJECTED_DUPLICATE_CANONICAL_CARRIER: ["curate-article-portfolio"],
  REJECTED_GLOBAL_CAPACITY_REACHED: ["curate-article-portfolio"],
};
export const REQUIRED_DETAILS: Readonly<Partial<Record<DropReason, readonly (keyof z.infer<typeof RejectionDetailsSchema>)[]>>> = {
  FETCH_FAILED_HTTP: ["http_status"], FETCH_TIMEOUT: ["timeout_ms"],
  REJECTED_SCREENING_MIN_WORDS: ["words_found", "words_required"],
  REJECTED_SCREENING_AGE_CEILING: ["age_hours", "max_age_hours"],
  ALREADY_PUBLISHED: ["matched_url_key", "published_on", "history_window_days"],
  SELECTED_BY_ANOTHER_RUN: ["matched_url_key"],
  SETTLED_FAILURE: ["matched_url_key", "failure_code"], BLOCKED_URL_MARKER: ["matched_url_key", "matched_url_marker"],
  MEDIA_CONTENT: ["media_match"],
  PRESS_RELEASE: ["content_evidence", "sample_chars_limit"],
  LINK_HEAVY: ["content_evidence", "max_link_density", "max_list_items", "words_found", "list_word_limit"],
  CONCEALED_TEXT: ["concealed_text_evidence"],
};
export const CANDIDATE_REJECTION_VERSION = "2026-12-14";
export const CandidateRejectionRecordSchema = z.strictObject({
  version: z.literal(CANDIDATE_REJECTION_VERSION).default(CANDIDATE_REJECTION_VERSION), date: DateStampSchema, traceId: TraceIdSchema,
  feed_id: SlugSchema, feed_url: UrlSchema, subject: z.enum(["feed", "article"]),
  candidate_id: CandidateIdSchema.nullable(), url_key: Sha256Schema.nullable(), canonical_url: UrlSchema.nullable(),
  title: z.string().nullable(), categories: z.array(z.string()), stage: RejectionStageSchema,
  drop_reason: DropReasonSchema, details: RejectionDetailsSchema, rejected_at: TimestampSchema,
}).superRefine((value, ctx) => {
  const article = value.subject === "article";
  if (article === (value.candidate_id === null)) {
    reject(ctx, "Article rejections require a captured candidate; feed rejections have none", ["candidate_id"]);
  }
  for (const field of ["url_key", "canonical_url", "title"] as const) {
    if (!article && value[field] !== null) reject(ctx, `Feed exclusions have no ${field}`, [field]);
    const missingTitle = field === "title" && [
      "FETCH_FAILED", "FETCH_FAILED_HTTP", "FETCH_TIMEOUT", "EXTRACT_FAILED", "EXTRACT_EMPTY",
      "ALREADY_PUBLISHED", "SETTLED_FAILURE", "SELECTED_BY_ANOTHER_RUN", "BLOCKED_URL_MARKER", "MEDIA_CONTENT",
    ].includes(value.drop_reason);
    if (article && value[field] === null && value.drop_reason !== "MISSING_REQUIRED_FIELDS" && !missingTitle) {
      reject(ctx, `Article exclusion requires ${field}`, [field]);
    }
  }
  if (value.canonical_url !== null && value.url_key !== null) checkUrlIdentity({ canonical_url: value.canonical_url, url_key: value.url_key }, ctx);
  if (value.date !== value.rejected_at.slice(0, 10)) reject(ctx, "Exclusion date must match its actual UTC decision day");
  if (!REASON_STAGES[value.drop_reason].includes(value.stage)) reject(ctx, "Reason does not belong to this stage");
  if (article && ["SOURCE_INACTIVE", "FEED_PARSE_FAILED", "FEED_EMPTY"].includes(value.drop_reason)) reject(ctx, "Reason requires a feed");
  if (!article && (value.stage !== "harvest-feeds" || [
    "MISSING_REQUIRED_FIELDS", "EXTRACT_FAILED", "EXTRACT_EMPTY", "MEDIA_CONTENT", "PRESS_RELEASE", "LINK_HEAVY",
    "CONCEALED_TEXT",
  ].includes(value.drop_reason))) {
    reject(ctx, "Feed outcome does not describe an article exclusion");
  }
  for (const field of REQUIRED_DETAILS[value.drop_reason] ?? []) {
    if (value.details[field] === null) reject(ctx, `${value.drop_reason} requires details.${field}`, ["details", field]);
  }
  if (value.drop_reason === "MEDIA_CONTENT") {
    const field = value.details.media_match === "enclosure" ? "matched_media_type_prefix" : "matched_url_marker";
    if (value.details[field] === null) reject(ctx, `MEDIA_CONTENT requires details.${field}`, ["details", field]);
  }
  if (value.drop_reason === "PRESS_RELEASE" && value.details.content_evidence?.press_release_marker_index == null) {
    reject(ctx, "PRESS_RELEASE requires a measured marker index", ["details", "content_evidence"]);
  }
}).meta({
  version: CANDIDATE_REJECTION_VERSION,
  readCompatibility: "current_only; a screening result is consumed in the process that made it and no later run reads one",
  changelog: [
    { version: CANDIDATE_REJECTION_VERSION, change: "Add the concealed-text refusal and its title and body counts." },
    { version: "2026-12-10", change: "Add the time-limited selected-by-another-run exclusion." },
    { version: "2026-11-04", change: "Require the captured UUIDv4 identity for every article refusal." },
    { version: "2026-11-03", change: "Associate rejections with their producing execution." },
    { version: "2026-11-02", change: "Earlier changes are in git." },
  ],
});
export type CandidateRejectionRecord = z.infer<typeof CandidateRejectionRecordSchema>;
export type RejectionDetails = z.infer<typeof RejectionDetailsSchema>;
