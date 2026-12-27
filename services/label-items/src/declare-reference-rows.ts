/** What do the classification reference collections hold, in every file that keeps one? */
import { z } from "zod";
import {
  checkUrlIdentity, DateStampSchema, RelPathSchema, reject, SchemaVersionSchema, Sha256Schema, SlugSchema,
  TimestampSchema, UrlSchema,
} from "@idhazh/common-contracts";
import { AppConfigSchema } from "@idhazh/common-contracts/config-files/app-config";
import { codePointLength } from "./split-article-text";

const Count = z.int().nonnegative();
const Share = z.number().gt(0).lte(1);
export const boundedText = (min: number, max: number) => z.string().refine(
  value => codePointLength(value) >= min && codePointLength(value) <= max, `text of ${min} to ${max} characters`,
);
const Host = boundedText(3, 253);
const Sha256 = Sha256Schema;

export const ReferenceSplitSchema = z.enum(["dev", "test"]);
export type ReferenceSplit = z.infer<typeof ReferenceSplitSchema>;
export const SPLITS = ReferenceSplitSchema.options;
export const ReferenceGroupBySchema = z.enum(["publisher", "source_domain", "host"]);
export const ReferencePublisherPartSchema = z.enum(["registered_name", "public_suffix", "host"]);
export const ReferenceFailureCodeSchema = z.enum([
  "robots_denied", "robots_unreachable", "blocked_address", "fetch_permanent", "fetch_transient",
  "body_truncated", "paywalled", "empty_text",
]);
export const ReferencePhaseSchema = z.enum(["import", "extraction", "cleaning", "selection"]);
export const ReferenceQualityFlagSchema = z.enum([
  "short", "no_sentence", "fragmented", "near_duplicate", "video_or_podcast", "promotional", "over_cleaned",
]);
export type ReferenceQualityFlag = z.infer<typeof ReferenceQualityFlagSchema>;
const ArticleStatusSchema = z.enum(["ok", "fetch_failed", "extract_failed", "robots_denied"]);

export const ReferenceLabelsSchema = z.strictObject({
  desk: SlugSchema.nullable().default(null),
  lenses: z.array(SlugSchema).default([]),
  article_kind: SlugSchema.nullable().default(null),
  stances: z.record(SlugSchema, SlugSchema).default({}),
  sentiment: SlugSchema.nullable().default(null),
  reference_summary: z.string().nullable().default(null),
  labelled_by: boundedText(0, 64).nullable().default(null),
  labelled_on: DateStampSchema.nullable().default(null),
  definition_version: DateStampSchema.nullable().default(null),
});
export type ReferenceLabels = z.infer<typeof ReferenceLabelsSchema>;

/** True while nobody has read the article. */
export function isUnlabelled(labels: ReferenceLabels): boolean {
  return labels.desk === null && labels.lenses.length === 0 && labels.article_kind === null
    && Object.keys(labels.stances).length === 0 && labels.sentiment === null && labels.labelled_by === null;
}

function stamped(version: string, change: string) {
  return { version, changelog: [{ version, change }], readCompatibility: "a row without a version reads as this one" };
}
const version = (current: string) => SchemaVersionSchema.default(current);

export const ReferenceDatasetRowSchema = z.strictObject({
  version: version("2026-09-14"),
  url_key: Sha256,
  canonical_url: UrlSchema,
  source_url: UrlSchema,
  source_domain: Host,
  source_id: SlugSchema,
  vertical: SlugSchema,
  published_date: DateStampSchema,
  title: boundedText(1, 512),
  article_words: z.int().min(1),
  article_sha256: Sha256,
  extractor_version: boundedText(1, 64),
  sanitizer_version: boundedText(1, 64),
  fetched_on: DateStampSchema,
  labels: ReferenceLabelsSchema.prefault({}),
  second_labels: ReferenceLabelsSchema.nullable().default(null),
}).superRefine(checkUrlIdentity)
  .meta(stamped("2026-09-14", "Description only, on three sentences the first labelling pass made false."));
export type ReferenceDatasetRow = z.infer<typeof ReferenceDatasetRowSchema>;

export const ReferenceSelectionSettingsSchema = z.strictObject({
  rows_per_domain_target: z.int().min(1).default(20),
  rows_max: z.int().min(1).default(1000),
  fill_shortfall: z.boolean().default(true),
  group_by: ReferenceGroupBySchema.default("publisher"),
  publisher_disambiguation: z.array(ReferencePublisherPartSchema).min(1)
    .default(["registered_name", "public_suffix", "host"]),
  generic_host_labels: z.array(SlugSchema).default(
    ["blog", "feed", "feeds", "mail", "news", "newsletter", "rss", "stories", "web", "www2"],
  ),
});

export const ReferenceCleaningSettingsSchema = z.strictObject({
  words_min: z.int().min(1).default(120),
  repeat_min_share: Share.default(0.5),
  repeat_min_count: z.int().min(2).default(3),
  publisher_min_articles: z.int().min(2).default(4),
  max_removed_share: Share.default(0.4),
  sentence_words_min: z.int().min(1).default(8),
  fragment_ratio_min: z.number().min(0).max(1).default(0.35),
  near_duplicate_jaccard: Share.default(0.7),
  promo_hits: z.int().min(1).default(2),
  drop_flags: z.array(ReferenceQualityFlagSchema).default(
    ["short", "no_sentence", "fragmented", "near_duplicate", "video_or_podcast"],
  ),
});

export const ReferenceLocalConfigSchema = z.strictObject({
  version: version("2026-09-13T13:05"),
  input_file: RelPathSchema.default("corpus/reference-dataset-2/urls.txt"),
  taxonomy_file: RelPathSchema.default("config/taxonomy.json"),
  sources_file: RelPathSchema.default("config/sources.json"),
  extract: AppConfigSchema.shape.extract,
  request_delay_seconds: z.number().min(0).default(1),
  selection: ReferenceSelectionSettingsSchema.prefault({}),
  cleaning: ReferenceCleaningSettingsSchema.prefault({}),
}).meta(stamped("2026-09-13T13:05", "Added the cleaning block."));
export type ReferenceLocalConfig = z.infer<typeof ReferenceLocalConfigSchema>;

export const ReferenceManifestRowSchema = z.strictObject({
  version: version("2026-12-08"),
  source_line: z.int().min(1),
  source_url: UrlSchema,
  canonical_url: UrlSchema,
  url_key: Sha256,
  source_domain: Host,
  host: Host,
  publisher: SlugSchema,
  source_id: SlugSchema.nullable().default(null),
  vertical: SlugSchema.nullable().default(null),
}).superRefine(checkUrlIdentity)
  .meta(stamped("2026-12-08", "Keep unambiguous feed identity without inferring an article label."));
export type ReferenceManifestRow = z.infer<typeof ReferenceManifestRowSchema>;

export const ReferenceExtractionRowSchema = z.strictObject({
  version: version("2026-09-13T13:05"),
  source_line: z.int().min(1),
  source_url: UrlSchema,
  canonical_url: UrlSchema,
  url_key: Sha256,
  source_domain: Host,
  host: Host,
  publisher: SlugSchema,
  vertical: SlugSchema.nullable().default(null),
  status: ArticleStatusSchema,
  failure_code: ReferenceFailureCodeSchema.nullable().default(null),
  failure_detail: boundedText(0, 512).nullable().default(null),
  text: z.string().nullable().default(null),
  article_words: Count.nullable().default(null),
  article_sha256: Sha256.nullable().default(null),
  fetched_at: TimestampSchema.nullable().default(null),
  extracted_at: TimestampSchema.nullable().default(null),
  extractor_version: boundedText(1, 64).nullable().default(null),
  sanitizer_version: boundedText(1, 64).nullable().default(null),
  quality_flags: z.array(ReferenceQualityFlagSchema).default([]),
}).superRefine((row, ctx) => {
  checkUrlIdentity(row, ctx);
  const succeeded = row.status === "ok";
  if (succeeded && row.failure_code !== null) reject(ctx, "a successful extraction carries no failure code");
  if (!succeeded && row.failure_code === null) reject(ctx, "a failed extraction has to say why");
  const provenance = [
    row.text, row.article_words, row.article_sha256, row.extracted_at, row.extractor_version, row.sanitizer_version,
  ];
  if (succeeded && provenance.includes(null)) reject(ctx, "a successful extraction carries its text and its provenance");
  if (!succeeded && provenance.some(value => value !== null)) {
    reject(ctx, "a failed extraction carries no text and no text provenance");
  }
  if (succeeded && row.text === "") reject(ctx, "an empty string is a failure, not a short article");
}).meta(stamped("2026-09-13T13:05", "Added quality_flags, defaulting to empty."));
export type ReferenceExtractionRow = z.infer<typeof ReferenceExtractionRowSchema>;

export const ReferenceSelectionRowSchema = z.strictObject({
  version: version("2026-09-13"),
  url_key: Sha256,
  source_url: UrlSchema,
  canonical_url: UrlSchema,
  source_domain: Host,
  host: Host,
  publisher: SlugSchema,
  vertical: SlugSchema.nullable().default(null),
  article_sha256: Sha256,
}).superRefine(checkUrlIdentity)
  .meta(stamped("2026-09-13", "Initial shape: the identity, the grouping fields and the text digest."));
export type ReferenceSelectionRow = z.infer<typeof ReferenceSelectionRowSchema>;

const Counts = z.record(z.string(), z.int());

export const ReferenceImportTotalsSchema = z.strictObject({
  input_lines: Count, blank_lines: Count, valid_urls: Count, unique_urls: Count, equivalent_urls: Count,
  invalid_lines: Count, unassigned_vertical: Count,
});

export const ReferenceExtractionTotalsSchema = z.strictObject({
  started_at: TimestampSchema, finished_at: TimestampSchema, manifest_sha256: Sha256,
  extractor_version: boundedText(1, 64), sanitizer_version: boundedText(1, 64),
  unique_attempted: Count, succeeded: Count, failed: Count, pending: Count, rows_succeeded: Count, rows_failed: Count,
  failure_codes: z.partialRecord(ReferenceFailureCodeSchema, z.int()).default({}),
  succeeded_by_publisher: z.record(SlugSchema, z.int()).default({}),
});

export const ReferenceCleaningTotalsSchema = z.strictObject({
  extraction_sha256: Sha256, articles_in: Count, articles_out: Count, articles_dropped: Count, words_in: Count,
  words_out: Count, lines_removed: Count, over_cleaned: Count,
  dropped_by_flag: z.partialRecord(ReferenceQualityFlagSchema, z.int()).default({}),
  flagged_by_flag: z.partialRecord(ReferenceQualityFlagSchema, z.int()).default({}),
  removed_words_by_publisher: z.record(SlugSchema, z.int()).default({}),
  removed_lines: z.record(SlugSchema, z.array(z.string())).default({}),
});

export const ReferenceSelectionTotalsSchema = z.strictObject({
  extraction_sha256: Sha256, group_by: ReferenceGroupBySchema, groups: Count, requested: Count, selected: Count,
  shortfall: Count,
  available_by_group: Counts.default({}), selected_by_group: Counts.default({}),
  extra_by_group: Counts.default({}), shortfall_by_group: Counts.default({}),
});

export const ReferenceMetadataSchema = z.strictObject({
  version: version("2026-09-13T13:05"),
  phase: ReferencePhaseSchema,
  generated_at: TimestampSchema,
  collection_schema: SlugSchema,
  input_path: RelPathSchema,
  input_sha256: Sha256,
  output_path: RelPathSchema,
  output_sha256: Sha256,
  rows: Count,
  verticals: z.record(SlugSchema, z.int()).default({}),
  domains: Counts.default({}),
  hosts: Counts.default({}),
  publishers: z.record(SlugSchema, z.int()).default({}),
  publisher_hosts: z.record(SlugSchema, z.array(z.string())).default({}),
  lengthened_publishers: z.record(SlugSchema, ReferencePublisherPartSchema).default({}),
  settings: ReferenceLocalConfigSchema,
  import_totals: ReferenceImportTotalsSchema.nullable().default(null),
  extraction_totals: ReferenceExtractionTotalsSchema.nullable().default(null),
  cleaning_totals: ReferenceCleaningTotalsSchema.nullable().default(null),
  selection_totals: ReferenceSelectionTotalsSchema.nullable().default(null),
}).superRefine((meta, ctx) => {
  const blocks = {
    import: meta.import_totals, extraction: meta.extraction_totals,
    cleaning: meta.cleaning_totals, selection: meta.selection_totals,
  };
  if (blocks[meta.phase] === null) reject(ctx, `a ${meta.phase} file carries no ${meta.phase} totals`);
  const strangers = Object.entries(blocks).filter(([name, block]) => name !== meta.phase && block !== null);
  if (strangers.length > 0) {
    reject(ctx, `a ${meta.phase} metadata file carries totals it did not produce: ${strangers.map(([name]) => name).sort().join(", ")}`);
  }
}).meta(stamped("2026-09-13T13:05", "Added the cleaning phase and its totals."));
export type ReferenceMetadata = z.infer<typeof ReferenceMetadataSchema>;
