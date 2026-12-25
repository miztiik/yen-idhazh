/** Which extracted article payloads a worker can hand to the summarizer. */
import { z } from "zod";
import {
  CountSchema, DigestItemIdSchema, NonNegativeSchema, PositiveCountSchema, SchemaVersionSchema,
  Sha256Schema, SlugSchema, TimestampSchema, UrlSchema, deriveUrlKey, reject,
} from "./primitives";
import { ItemHealthFailureCodeSchema } from "./item-health-failure.schema";

export const ARTICLE_VERSION = "2026-12-20";
export const ARTICLE_WRITE_VERSION = "2026-12-08";

const UntrustedLineSchema = z.string().min(1).max(500);
const ArticleStatusSchema = z.enum(["ok", "fetch_failed", "extract_failed", "robots_denied"]);
const SourceFormSchema = z.enum(["article", "abstract", "unknown"]);
const TitleSourceSchema = z.enum(["feed", "page"]);

const articleCommonShape = {
  version: SchemaVersionSchema.default(ARTICLE_WRITE_VERSION),
  item_id: DigestItemIdSchema,
  url_key: Sha256Schema,
  source_url: UrlSchema.nullable().default(null),
  canonical_url: UrlSchema,
  source_id: SlugSchema,
  tier: PositiveCountSchema,
  source_form: SourceFormSchema.default("unknown"),
  entities: z.array(SlugSchema).default([]),
  events: z.array(SlugSchema).default([]),
  rank_score: NonNegativeSchema,
  title: UntrustedLineSchema.nullable().default(null),
  title_source: TitleSourceSchema.nullable().default(null),
  text: z.string().nullable().default(null),
  word_count: CountSchema.default(0),
  source_word_count: CountSchema.nullable().default(null),
  corroborated_word_count: CountSchema.nullable().default(null),
  token_count: CountSchema.default(0),
  brief: z.boolean().default(false),
  truncated: z.boolean().default(false),
  truncated_at_tokens: PositiveCountSchema.nullable().default(null),
  context_cropped: z.boolean().optional(),
  published_at: TimestampSchema.nullable().default(null),
  fetched_at: TimestampSchema,
  status: ArticleStatusSchema,
  failure_code: ItemHealthFailureCodeSchema.nullable().default(null),
  failure_detail: UntrustedLineSchema.nullable().default(null),
  extractor_version: z.string().min(1),
  sanitizer_version: z.string().min(1),
};

const CurrentArticleSchema = z.strictObject({
  ...articleCommonShape,
  section_id: SlugSchema.nullable(),
  tags: z.array(SlugSchema),
  carried_by: PositiveCountSchema.nullable().default(null),
});

const LegacyArticleSchema = z.strictObject({
  ...articleCommonShape,
  vertical: SlugSchema,
  desk: SlugSchema.nullable().default(null),
  secondary_desk: SlugSchema.nullable().default(null),
  lenses: z.array(SlugSchema).default([]),
  carried_by: PositiveCountSchema.default(1),
  source_url: UrlSchema,
});

export function validateArticleTruncation(
  value: Pick<z.output<typeof CurrentArticleSchema>,
    "version" | "context_cropped" | "status" | "word_count" | "source_word_count" | "truncated" | "truncated_at_tokens">,
  ctx: z.RefinementCtx,
): void {
  const cropped = value.context_cropped === true;
  if (cropped && (value.version !== ARTICLE_VERSION || value.status !== "ok"
    || value.word_count === 0 || value.source_word_count === null || value.word_count >= value.source_word_count)) {
    reject(ctx, "A context crop requires the crop version and a shorter usable article", ["context_cropped"]);
  }
  if (value.truncated !== (value.truncated_at_tokens !== null || cropped)) {
    reject(ctx, "truncated must agree with the extraction cap or context crop", ["truncated"]);
  }
  if (value.source_word_count !== null && value.source_word_count < value.word_count) {
    reject(ctx, "source_word_count counts the body before the cap, so it is not less", ["source_word_count"]);
  }
}

const fetchOrExtractFailureCodes = new Set([
  "robots_denied", "robots_unreachable", "blocked_address", "http_client_error",
  "http_rate_limited", "http_server_error", "network_error", "no_text", "no_title",
  "too_short", "not_prose", "boilerplate", "contaminated", "paywalled", "unsupported_form", "unknown",
]);
const okArticleFailureCodes = new Set(["too_short", "not_prose", "boilerplate", "contaminated"]);

const ArticlePayloadSchema = z.union([CurrentArticleSchema, LegacyArticleSchema]).superRefine((value, ctx) => {
  if (deriveUrlKey(value.canonical_url) !== value.url_key) {
    reject(ctx, "url_key must be the sha256 of canonical_url, recomputed on read", ["url_key"]);
  }

  if ("section_id" in value) {
    if (new Set(value.tags).size !== value.tags.length) reject(ctx, "tags must be distinct", ["tags"]);
  } else {
    if (!value.item_id.startsWith(`${value.vertical}-`)) {
      reject(ctx, "item_id must be addressed <vertical>-<NN>", ["item_id"]);
    }
    if (new Set(value.lenses).size !== value.lenses.length) reject(ctx, "lenses must be distinct", ["lenses"]);
  }

  if (value.status === "ok") {
    if (value.text === null || value.text.length === 0) reject(ctx, "an ok article carries text", ["text"]);
    if (value.title === null && value.title_source !== null) {
      reject(ctx, "an article without a source headline names no title_source", ["title_source"]);
    }
    if (value.failure_detail !== null) reject(ctx, "an ok article carries no failure_detail", ["failure_detail"]);
    if (value.failure_code !== null && !okArticleFailureCodes.has(value.failure_code)) {
      reject(ctx, "an ok article carries only a recorded extract signal", ["failure_code"]);
    }
  } else {
    if (value.failure_detail === null) reject(ctx, "a failed article must record why", ["failure_detail"]);
    if (value.title_source !== null) {
      reject(ctx, "a failed article publishes no headline, so it names no source", ["title_source"]);
    }
  }

  if (value.failure_code !== null && !fetchOrExtractFailureCodes.has(value.failure_code)) {
    reject(ctx, "article failure_code must belong to fetch or extract", ["failure_code"]);
  }
  validateArticleTruncation(value, ctx);
  if (new Set(value.events).size !== value.events.length) reject(ctx, "events must be distinct", ["events"]);
});

export const ArticleSchema = ArticlePayloadSchema.meta({
  version: ARTICLE_VERSION,
  readCompatibility: "Unmarked Articles retain their extraction-cap rules and unstamped write version.",
  changelog: [
    {
      version: ARTICLE_VERSION,
      change: "Accept a marked context crop without changing unmarked Article writes.",
      why: "Readers can validate the saved excerpt before Work starts writing it.",
    },
    {
      version: ARTICLE_WRITE_VERSION,
      change: "Read current section and tag decisions without legacy feed labels.",
      why: "Prepared articles can leave feed labels, offered URL and carrier count unknown.",
    },
    {
      version: "2026-12-05",
      change: "Expand the shared failure vocabulary with summary_too_short.",
      why: "The code is summarize-only; the accepted article failure codes do not change.",
    },
    {
      version: "2026-12-03",
      change: "Record page-observed source form, including unknown.",
      why: "A feed does not establish what the extractor read.",
    },
    {
      version: "2026-08-21",
      change: "Earlier changes are in this file's git history.",
      why: "A changelog says what moved lately; git is the archive.",
    },
  ],
});

export type Article = z.infer<typeof ArticleSchema>;
