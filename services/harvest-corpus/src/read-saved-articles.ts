/** Read only an operator-owned, same-run worker download; never discover a run. */
import { constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import {
  deriveUrlKey, DigestItemIdSchema, SchemaVersionSchema as SharedSchemaVersionSchema, Sha256Schema as SharedSha256Schema,
  SlugSchema as SharedSlugSchema, TimestampSchema as SharedTimestampSchema, UrlSchema as SharedUrlSchema,
} from "@idhazh/common-contracts";
import { ARTICLE_VERSION, ARTICLE_WRITE_VERSION, validateArticleTruncation } from "@idhazh/common-contracts/schemas/article";
import { DigestContentLabelsSchema } from "@idhazh/common-contracts/schemas/digest-content-labels";
import { CorpusFault } from "./declare-corpus-contracts";
import type { CorpusStartup } from "./declare-corpus-contracts";
import type { CorpusSettings } from "./load-corpus-settings";
import { loadCorpusPublishers } from "./load-corpus-publishers";
import type { RollingCandidate } from "./rotate-corpus-articles";

const exact = (value: string) => value === value.trim();
const SchemaVersionSchema = SharedSchemaVersionSchema.refine(exact);
const Sha256Schema = SharedSha256Schema.length(64);
const SlugSchema = SharedSlugSchema.refine(exact);
const TimestampSchema = SharedTimestampSchema.length(20);
const UrlSchema = SharedUrlSchema.refine(value => exact(value) && !value.includes("\u0085"));
const ItemIdSchema = DigestItemIdSchema.refine(exact);
// Python counts Unicode code points, not JavaScript UTF-16 code units.
const LineSchema = z.string().min(1).refine(value => Array.from(value).length <= 500, "Line exceeds native character bound");
const NonnegativeIntegerSchema = z.number().int().nonnegative();
// Keep the complete declared enum; Article's stage validator narrows acceptance.
export const SavedArticleFailureCodeSchema = z.enum([
  "not_attempted",
  "robots_denied", "robots_unreachable", "blocked_address", "http_client_error",
  "http_rate_limited", "http_server_error", "network_error", "no_text", "no_title",
  "too_short", "not_prose", "boilerplate", "contaminated", "paywalled",
  "unsupported_form", "model_unreachable", "model_refused", "model_timed_out",
  "context_exceeded", "output_truncated", "labels_truncated", "bad_shape",
  "summary_too_short", "length_out_of_range", "copied_source", "leaked_address",
  "shard_out_of_time", "unknown",
]);
const ArticleFailureCodes = new Set([
  "robots_denied", "robots_unreachable", "blocked_address", "http_client_error",
  "http_rate_limited", "http_server_error", "network_error", "no_text", "no_title",
  "too_short", "not_prose", "boilerplate", "contaminated", "paywalled", "unsupported_form", "unknown",
]);
const ExtractSignals = new Set(["too_short", "not_prose", "boilerplate", "contaminated"]);
/** The full saved article as written, not a corpus projection. */
export const SavedArticleFieldsSchema = z.strictObject({
  version: SchemaVersionSchema.default(ARTICLE_WRITE_VERSION),
  item_id: ItemIdSchema,
  url_key: Sha256Schema,
  source_url: UrlSchema.nullable().default(null),
  canonical_url: UrlSchema,
  source_id: SlugSchema,
  tier: z.number().int().positive(),
  source_form: z.enum(["article", "abstract", "unknown"]).default("unknown"),
  vertical: SlugSchema.nullable().optional(),
  desk: SlugSchema.nullable().optional(),
  secondary_desk: SlugSchema.nullable().optional(),
  section_id: DigestContentLabelsSchema.shape.section_id.optional(),
  tags: DigestContentLabelsSchema.shape.tags.optional(),
  lenses: z.array(SlugSchema).optional(),
  events: z.array(SlugSchema).default([]),
  entities: z.array(SlugSchema).default([]),
  carried_by: z.number().int().min(1).nullable().default(null),
  rank_score: z.number().nonnegative(),
  title: LineSchema.nullable().default(null),
  title_source: z.enum(["feed", "page"]).nullable().default(null),
  text: z.string().nullable().default(null),
  word_count: NonnegativeIntegerSchema.default(0),
  source_word_count: NonnegativeIntegerSchema.nullable().default(null),
  corroborated_word_count: NonnegativeIntegerSchema.nullable().default(null),
  token_count: NonnegativeIntegerSchema.default(0),
  brief: z.boolean().default(false),
  truncated: z.boolean().default(false),
  truncated_at_tokens: z.number().int().min(1).nullable().default(null),
  context_cropped: z.boolean().optional(),
  published_at: TimestampSchema.nullable().default(null),
  fetched_at: TimestampSchema,
  status: z.enum(["ok", "fetch_failed", "extract_failed", "robots_denied"]),
  failure_code: SavedArticleFailureCodeSchema.nullable().default(null),
  failure_detail: LineSchema.nullable().default(null),
  extractor_version: z.string().min(1),
  sanitizer_version: z.string().min(1),
}).superRefine((value, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.url_key !== deriveUrlKey(value.canonical_url)) invalid("Article canonical identity must agree");
  if (value.section_id !== undefined || value.tags !== undefined) {
    if (value.section_id === undefined || value.tags === undefined || value.vertical !== undefined
      || value.desk !== undefined || value.secondary_desk !== undefined || value.lenses !== undefined) {
      invalid("Current labels require section_id and tags without legacy labels");
    }
  } else if (!value.vertical || !value.item_id.startsWith(`${value.vertical}-`)) {
    invalid("Article vertical identity must agree");
  } else if (value.source_url === null || value.carried_by === null) {
    invalid("Legacy articles require source_url and carried_by");
  }
  if (value.status === "ok") {
    if (!value.text) invalid("An ok article carries text");
    if (value.title === null && value.title_source !== null) invalid("A headless article names no title source");
    if (value.failure_detail !== null) invalid("An ok article carries no failure detail");
    if (value.failure_code !== null && !ExtractSignals.has(value.failure_code)) invalid("An ok article carries only extract signals");
  } else {
    if (value.failure_detail === null) invalid("A failed article records why");
    if (value.title_source !== null) invalid("A failed article names no title source");
  }
  if (value.failure_code !== null && !ArticleFailureCodes.has(value.failure_code)) invalid("Article failures belong to fetch or extract");
  validateArticleTruncation(value, ctx);
  if (value.lenses && new Set(value.lenses).size !== value.lenses.length) invalid("Lenses must be distinct");
  if (new Set(value.events).size !== value.events.length) invalid("Events must be distinct");
}).transform(value => {
  if (value.tags !== undefined) return value;
  return { ...value, desk: value.desk ?? null, secondary_desk: value.secondary_desk ?? null, lenses: value.lenses ?? [] };
}).meta({
  version: ARTICLE_VERSION,
  readCompatibility: "Read both current and legacy Article fields without changing identity or intake eligibility.",
  changelog: [
    { version: ARTICLE_VERSION, change: "Accept a marked context crop without changing unmarked Article writes." },
    { version: ARTICLE_WRITE_VERSION, change: "Read current Article labels and unknown carrier facts." },
    { version: "2026-12-05", change: "Copy the native saved Article boundary for corpus intake." },
  ],
});

// Article's non-strict integer, float and boolean fields accept native Pydantic
// scalar spellings. Tier alone is strict. Preserve unknown keys so the closed
// object still refuses them; normalization is not projection or source trust.
function nativeArticleScalars(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const value = { ...raw } as Record<string, unknown>;
  if (!Object.hasOwn(value, "section_id") && !Object.hasOwn(value, "tags") && !Object.hasOwn(value, "carried_by")) {
    value.carried_by = 1;
  }
  for (const field of [
    "carried_by", "word_count", "source_word_count", "corroborated_word_count",
    "token_count", "truncated_at_tokens",
  ]) {
    const cell = value[field];
    if (typeof cell === "boolean") value[field] = Number(cell);
    else if (typeof cell === "string" && /^[+-]?[0-9](?:_?[0-9])*(?:\.0(?:_?0)*)?$/.test(cell.trim())) {
      value[field] = Number(cell.replaceAll("_", ""));
    }
  }
  const score = value.rank_score;
  if (typeof score === "boolean") value.rank_score = Number(score);
  else if (typeof score === "string" && /^[+-]?(?:[0-9](?:_?[0-9])*(?:\.(?:[0-9](?:_?[0-9])*)?)?|\.[0-9](?:_?[0-9])*)(?:[eE][+-]?[0-9](?:_?[0-9])*)?$/.test(score.trim())) {
    value.rank_score = Number(score.replaceAll("_", ""));
  }
  for (const field of ["brief", "truncated"]) {
    const cell = value[field];
    if (cell === 0 || cell === 1) value[field] = Boolean(cell);
    else if (typeof cell === "string") {
      if (["0", "off", "f", "false", "n", "no"].includes(cell.toLowerCase())) value[field] = false;
      else if (["1", "on", "t", "true", "y", "yes"].includes(cell.toLowerCase())) value[field] = true;
    }
  }
  return value;
}

export const SavedArticleSchema = z.preprocess(nativeArticleScalars, SavedArticleFieldsSchema);

type IntakeCounts = {
  observed_items: number; eligible_articles: number; invalid_items: number;
  fetch_failed_items: number; extract_failed_items: number; quality_rejected_items: number;
  truncated_candidates: number;
};
export type SavedArticleIntake = {
  coverage: "read" | "partial" | "unknown" | "not_read";
  candidates: RollingCandidate[];
  counts: IntakeCounts;
  noInput: boolean;
};

function cancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new CorpusFault(
      (signal.reason instanceof CorpusFault && signal.reason.code === "timeout")
      || (signal.reason instanceof DOMException && signal.reason.name === "TimeoutError")
      ? "timeout" : "interrupted");
  }
}

/**
 * Provenance is transport-owned: the digest caller verifies the current attempt's
 * items-* archives and copies only named Article files to one private directory.
 * Work writes <item_id>.article.json beside the other item files and inputs.json.
 * None of those names or Article fields binds an execution/attempt/SHA.
 *
 * The trusted startup binds this exact root to its invocation. The caller must
 * create it fresh and populate it by authenticated same-run artifact download;
 * a date directory reused from disk cannot satisfy that precondition. There is
 * no run_id wrapper in the existing worker format to validate or invent here.
 * Root selection, freshness and transport identity must be checked by the
 * operator handoff; this function refuses root substitution and foreign layout.
 */
export async function readSavedArticles(input: {
  checkoutRoot: string;
  root: string | null;
  startup: CorpusStartup["harvest"];
  settings: CorpusSettings;
  maxItems: number;
  signal: AbortSignal;
}): Promise<SavedArticleIntake> {
  const { root, startup, settings, signal } = input;
  cancelled(signal);
  const counts: IntakeCounts = {
    observed_items: 0, eligible_articles: 0, invalid_items: 0, fetch_failed_items: 0,
    extract_failed_items: 0, quality_rejected_items: 0, truncated_candidates: 0,
  };
  const absent = (): SavedArticleIntake => ({ coverage: "not_read", candidates: [], counts, noInput: true });
  if (root === null || startup.input_root === null) {
    if (root !== null || startup.input_root !== null) throw new CorpusFault("invalid_input");
    return absent();
  }
  if (resolve(root) !== resolve(input.checkoutRoot, startup.input_root)) throw new CorpusFault("invalid_input");
  if (!Number.isSafeInteger(input.maxItems) || input.maxItems < 1 || input.maxItems > settings.max_items_per_run) {
    throw new CorpusFault("input_limit");
  }
  try {
    const rootStat = await lstat(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new CorpusFault("invalid_input");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return absent();
    throw error instanceof CorpusFault ? error : new CorpusFault("invalid_input");
  }

  // Fixed native worker bundle: four item payload suffixes and one inputs.json.
  // Stream directory entries rather than materializing arbitrary metadata first.
  const entryLimit = settings.max_items_per_run * 4 + 1;
  const names: string[] = [];
  let entries = 0;
  try {
    const directory = await opendir(root, { bufferSize: 1 });
    for await (const entry of directory) {
      cancelled(signal);
      if (++entries > entryLimit) throw new CorpusFault("input_limit");
      if (entry.name.endsWith(".article.json")) {
        names.push(entry.name);
      } else if (entry.isSymbolicLink() || !entry.isFile() || (
        entry.name !== "inputs.json" && !/\.(summary|eval|visual)\.json$/.test(entry.name)
      )) {
        throw new CorpusFault("invalid_input");
      }
      // Summary, Eval, visual and inputs contents are never opened.
    }
  } catch (error) {
    throw error instanceof CorpusFault ? error : new CorpusFault("invalid_input");
  }
  if (names.length === 0) return absent();
  names.sort();
  const partial = names.length > input.maxItems;
  const selected = names.slice(0, input.maxItems);
  const readable: { name: string; size: number; ino: number; dev: number }[] = [];
  let plannedBytes = 0;
  for (const name of selected) {
    cancelled(signal);
    counts.observed_items++;
    if (!ItemIdSchema.safeParse(name.slice(0, -".article.json".length)).success) {
      counts.invalid_items++;
      continue;
    }
    try {
      const stat = await lstat(join(root, name));
      if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || stat.size > settings.max_article_bytes) {
        counts.invalid_items++;
        continue;
      }
      // Admission to the read list happens only after size and file-type checks.
      plannedBytes += stat.size;
      if (plannedBytes > settings.max_input_bytes) throw new CorpusFault("input_limit");
      readable.push({ name, size: stat.size, ino: stat.ino, dev: stat.dev });
    } catch (error) {
      if (error instanceof CorpusFault) throw error;
      counts.invalid_items++;
    }
  }

  const publishers = await loadCorpusPublishers(input.checkoutRoot, signal);
  const candidates: RollingCandidate[] = [];
  let readBytes = 0;
  for (const metadata of readable) {
    cancelled(signal);
    try {
      const path = join(root, metadata.name); // Names came from the owned directory, not Article text.
      const before = await lstat(path);
      if (before.isSymbolicLink() || !before.isFile() || before.nlink !== 1) {
        counts.invalid_items++;
        continue;
      }
      const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      let bytes: Buffer;
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.ino !== metadata.ino || stat.dev !== metadata.dev || stat.size !== metadata.size) {
          counts.invalid_items++;
          continue;
        }
        // Read the admitted size only; never use unbounded readFile after stat.
        bytes = Buffer.alloc(metadata.size);
        let offset = 0;
        while (offset < bytes.length) {
          cancelled(signal);
          const read = await handle.read(bytes, offset, bytes.length - offset, offset);
          readBytes += read.bytesRead;
          if (readBytes > settings.max_input_bytes) throw new CorpusFault("input_limit");
          if (read.bytesRead === 0) break;
          offset += read.bytesRead;
        }
        const after = await handle.stat();
        if (offset !== bytes.length || after.size !== metadata.size || after.mtimeMs !== stat.mtimeMs) {
          counts.invalid_items++;
          continue;
        }
      } finally {
        await handle.close();
      }
      const payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      const parsed = SavedArticleSchema.safeParse(payload);
      if (!parsed.success || parsed.data.item_id !== metadata.name.slice(0, -".article.json".length)) {
        counts.invalid_items++;
        continue;
      }
      const article = parsed.data;
      if (article.status === "fetch_failed" || article.status === "robots_denied") {
        counts.fetch_failed_items++;
      } else if (article.status === "extract_failed") {
        counts.extract_failed_items++;
      } else if (article.failure_code !== null || !article.text?.trim()) {
        counts.quality_rejected_items++;
      } else {
        candidates.push({
          row: { url_key: deriveUrlKey(article.canonical_url), captured_at: article.fetched_at,
            text: article.text, truncated: article.truncated, publisher_id: publishers.get(article.source_id) ?? null,
            substance_share: null },
          substanceScore: null, substanceWords: article.word_count,
        });
      }
    } catch (error) {
      cancelled(signal);
      if (error instanceof CorpusFault) throw error;
      counts.invalid_items++;
    }
  }
  cancelled(signal);
  candidates.sort((left, right) => (left.row.captured_at ?? "").localeCompare(right.row.captured_at ?? ""));
  const keys = new Set<string>();
  const distinct = candidates.filter(({ row }) => {
    if (row.url_key === null) return true;
    if (keys.has(row.url_key)) return false;
    keys.add(row.url_key);
    return true;
  });
  counts.eligible_articles = distinct.length;
  counts.truncated_candidates = distinct.filter(({ row }) => row.truncated).length;
  return { coverage: partial ? "partial" : "read", candidates: distinct, counts, noInput: false };
}
