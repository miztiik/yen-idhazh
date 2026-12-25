/** Which scalar spellings do shared and native TypeScript contracts admit? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { CONTRACT_VERSION } from "../version";

export const VersionSchema = z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION);
export const SchemaVersionSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/);
export const DateStampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const MonthStampSchema = z.string().regex(/^\d{4}-\d{2}$/);
export const YearStampSchema = z.string().regex(/^\d{4}$/);
export const TimestampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
export const SlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const DigestItemIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/);
export const RunIdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}-[0-9]+$/);
export const UrlSchema = z.string().max(2048).regex(/^https?:\/\/[^\s"'<>\\]+$/);
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
export const CandidateIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const CommitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);
export const UnitIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const FileIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const JobNameSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9_-]*$/);
export const ServerJobSchema = z.enum(["plan", "work", "assemble", "visuals", "runtime", "decide", "migrate", "run-tasks", "history", "save_council_results", "collect", "operator"]);
export const FiniteSchema = z.number().finite();
export const NonNegativeSchema = FiniteSchema.nonnegative();
export const PositiveSchema = FiniteSchema.positive();
/** Meta key on a list whose stored items may be null, as Python files a flat list of strings; rows still refuse a null. */
export const STORED_ITEMS_NULLABLE_KEY = "storedItemsNullable";
export const CountSchema = z.int().nonnegative();
export const PositiveCountSchema = z.int().positive();
export const NonEmptySchema = z.string().min(1);
export const PrivatePathSchema = z.string().min(1).refine(
  value => !value.startsWith("/") && !value.includes("\\") && !value.includes(":"),
  "Private output must be relative to the checkout with POSIX separators",
);
const relativePathSegment = "[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*";
export const RelPathSchema = z.string().max(512).regex(new RegExp(`^${relativePathSegment}(?:/${relativePathSegment})*$`));
export const PlanningStageSchema = z.enum(["harvest-feeds", "screen-article-candidates", "curate-article-portfolio", "partition-article-shards", "seal-article-ledger"]);
export const RejectionStageSchema = z.enum(["harvest-feeds", "screen-article-candidates", "curate-article-portfolio"]);

export function hasUrlCredentials(url: URL): boolean {
  return Boolean(url.username || url.password)
    || [...url.searchParams.keys()].some(key => /token|secret|signature|credential|authorization|key|auth|sig/i.test(key));
}

const DIGEST_ITEM_ID_PREFIX = "article-";
const DIGEST_ITEM_ID_HASH_BITS = 80;
const CROCKFORD_BASE32_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const DIGEST_ITEM_TOKEN = /^[0-9a-hjkmnp-tv-z]{16}$/;

export function hasClusterPlacementAddress({ item_id, vertical }: { item_id: string; vertical?: string | null | undefined }) {
  return vertical == null
    ? item_id.startsWith(DIGEST_ITEM_ID_PREFIX) && DIGEST_ITEM_TOKEN.test(item_id.slice(DIGEST_ITEM_ID_PREFIX.length))
    : item_id.startsWith(`${vertical}-`);
}

export function deriveUrlKey(canonicalUrl: string): string {
  return createHash("sha256").update(canonicalUrl, "utf8").digest("hex");
}

/** Keep the established short suffix without tying a reader's link to a filing label. */
export function deriveDigestItemId(urlKey: string): string {
  const key = Sha256Schema.parse(urlKey);
  const leadingBits = BigInt(`0x${key.slice(0, DIGEST_ITEM_ID_HASH_BITS / 4)}`);
  let suffix = "";
  for (let shift = DIGEST_ITEM_ID_HASH_BITS - 5; shift >= 0; shift -= 5) {
    suffix += CROCKFORD_BASE32_ALPHABET.charAt(Number((leadingBits >> BigInt(shift)) & 0x1fn));
  }
  return `${DIGEST_ITEM_ID_PREFIX}${suffix}`;
}

export function reject(ctx: z.RefinementCtx, message: string, path: PropertyKey[] = []): void {
  ctx.addIssue({ code: "custom", message, path });
}

export function checkUrlIdentity(value: { canonical_url: string; url_key: string }, ctx: z.RefinementCtx): void {
  if (deriveUrlKey(value.canonical_url) !== value.url_key) reject(ctx, "url_key must match canonical_url", ["url_key"]);
}
