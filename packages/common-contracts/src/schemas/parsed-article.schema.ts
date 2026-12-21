/** Which successful extraction facts may enter the private run's text export? */
import { z } from "zod";
import {
  CandidateIdSchema, CommitShaSchema, NonEmptySchema, PositiveCountSchema, RunIdSchema,
  Sha256Schema, SlugSchema, TimestampSchema, UrlSchema, checkUrlIdentity, hasUrlCredentials, reject,
} from "./primitives";

export const PARSED_ARTICLE_VERSION = "2026-11-30" as const;
const ExportAddressSchema = UrlSchema.refine(value =>
  URL.canParse(value) && !hasUrlCredentials(new URL(value)),
"Article export addresses must not contain credentials");

export const ParsedArticleSchema = z.strictObject({
  schema_version: z.literal(PARSED_ARTICLE_VERSION),
  run_id: RunIdSchema, attempt: PositiveCountSchema, git_sha: CommitShaSchema,
  candidate_id: CandidateIdSchema, canonical_url: ExportAddressSchema, url_key: Sha256Schema,
  title: NonEmptySchema, feed_id: SlugSchema, feed_title: NonEmptySchema, feed_url: ExportAddressSchema,
  publisher_id: SlugSchema.nullable(), author: NonEmptySchema.nullable(), categories: z.array(NonEmptySchema),
  published_at: TimestampSchema.nullable().describe("Feed-derived source time in UTC, when available."),
  collected_at: TimestampSchema.describe("Actual UTC instant recorded for the successful fetch."),
  article_text: NonEmptySchema, word_count: PositiveCountSchema,
}).superRefine((value, ctx) => {
  checkUrlIdentity(value, ctx);
  if (value.canonical_url.includes("#")) reject(ctx, "Parsed article address must not contain a fragment", ["canonical_url"]);
}).meta({
  version: PARSED_ARTICLE_VERSION,
  changelog: [{ version: PARSED_ARTICLE_VERSION, change: "Retain uncapped sanitized extraction with its source and execution identity." }],
});

export type ParsedArticle = z.infer<typeof ParsedArticleSchema>;
