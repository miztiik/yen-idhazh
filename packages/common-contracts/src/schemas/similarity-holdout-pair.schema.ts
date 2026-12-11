/** Which two published articles did a labeller compare, and were they one news event? */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  deriveUrlKey,
  reject,
  SchemaVersionSchema,
  UrlSchema,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const SIMILARITY_HOLDOUT_PAIR_VERSION = "2026-09-19" as const;
export const SIMILARITY_HOLDOUT_PAIR_ACCEPTED_VERSIONS = [
  SIMILARITY_HOLDOUT_PAIR_VERSION,
  "2026-09-18",
] as const;

export const HOLDOUT_PAIR_CSV_COLUMNS = [
  "version",
  "left_url",
  "right_url",
  "left_date",
  "right_date",
  "left_title",
  "right_title",
  "same_story",
  "marked_on",
  "note",
] as const;

const ONE_LINE_MAX = 200;
const UNPRINTABLE_FALLBACK = "unprintable";

const ASCII_SPELLINGS: Readonly<Record<string, string>> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201a": "'",
  "\u201b": "'",
  "\u2039": "'",
  "\u203a": "'",
  "\u201c": "\"",
  "\u201d": "\"",
  "\u201e": "\"",
  "\u201f": "\"",
  "\u00ab": "\"",
  "\u00bb": "\"",
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2015": "-",
  "\u2212": "-",
  "\u2026": "...",
  "\u2022": "*",
  "\u00b7": ".",
  "\u2044": "/",
  "\ufffd": "?",
};

export const HoldoutOneLineSchema = z.string().min(1).max(ONE_LINE_MAX).regex(/^[ -~]+$/);

export function foldHoldoutOneLine(text: string, absent = UNPRINTABLE_FALLBACK): string {
  const collapsed = text.trim().split(/\s+/).filter(Boolean).join(" ");
  let spelled = "";
  for (const ch of collapsed) {
    spelled += ASCII_SPELLINGS[ch] ?? ch;
  }
  const decomposed = spelled.normalize("NFKD").replace(/\p{M}/gu, "");
  const ascii = decomposed.replace(/[^\x20-\x7e]+/g, "?").trim();
  const bounded = ascii.slice(0, ONE_LINE_MAX).trim();
  return bounded.length >= 1 ? bounded : absent.slice(0, ONE_LINE_MAX);
}

export function foldHoldoutCell(value: string, absent = UNPRINTABLE_FALLBACK): string {
  return value === "" ? "" : foldHoldoutOneLine(value, absent);
}

export const SimilarityHoldoutPairSchema = z.strictObject({
  version: SchemaVersionSchema.default(SIMILARITY_HOLDOUT_PAIR_VERSION),
  left_url: UrlSchema,
  right_url: UrlSchema,
  left_date: AccountingDaySchema,
  right_date: AccountingDaySchema,
  left_title: HoldoutOneLineSchema,
  right_title: HoldoutOneLineSchema,
  same_story: z.boolean(),
  marked_on: AccountingDaySchema,
  note: HoldoutOneLineSchema,
}).superRefine((row, ctx) => {
  if (!(SIMILARITY_HOLDOUT_PAIR_ACCEPTED_VERSIONS as readonly string[]).includes(row.version)) {
    reject(ctx, `unrecognized similarity-holdout-pair version ${row.version}`, ["version"]);
  }
  if (row.left_url === row.right_url) {
    reject(ctx, `a holdout pair is two articles, and both cells are ${row.left_url}`);
  }
}).meta({
  version: SIMILARITY_HOLDOUT_PAIR_VERSION,
  changelog: [
    { version: "2026-09-19", change: "A judge labels this file, not only a person. No field moved." },
    { version: "2026-09-18", change: "Initial shape: two addresses, two headlines, a mark and its reason." },
  ],
});

export type SimilarityHoldoutPair = z.infer<typeof SimilarityHoldoutPairSchema>;
export type SimilarityHoldoutPairInput = z.input<typeof SimilarityHoldoutPairSchema>;

export const SimilarityHoldoutPairContract = {
  schemaVersion: SIMILARITY_HOLDOUT_PAIR_VERSION,
  acceptedSchemaVersions: SIMILARITY_HOLDOUT_PAIR_ACCEPTED_VERSIONS,
  schema: SimilarityHoldoutPairSchema,
} as const;

export function deriveHoldoutLeftUrlKey(row: Pick<SimilarityHoldoutPair, "left_url">): string {
  return deriveUrlKey(row.left_url);
}

export function deriveHoldoutRightUrlKey(row: Pick<SimilarityHoldoutPair, "right_url">): string {
  return deriveUrlKey(row.right_url);
}

export function deriveHoldoutPairKey(leftUrl: string, rightUrl: string): string {
  const [low, high] = [deriveUrlKey(leftUrl), deriveUrlKey(rightUrl)].sort() as [string, string];
  return createHash("sha256").update(low + high, "utf8").digest("hex");
}

export function createSimilarityHoldoutPair(input: SimilarityHoldoutPairInput): SimilarityHoldoutPair {
  return SimilarityHoldoutPairSchema.parse({
    ...input,
    left_title: foldHoldoutCell(input.left_title),
    right_title: foldHoldoutCell(input.right_title),
    note: foldHoldoutCell(input.note),
  });
}

export function parseHoldoutMarkCell(cell: string): boolean {
  const normalized = cell.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(`same_story is ${JSON.stringify(cell)}, and a mark has to be one of ['false', 'true']`);
}

export function toHoldoutCsvRow(row: SimilarityHoldoutPair): Record<(typeof HOLDOUT_PAIR_CSV_COLUMNS)[number], string> {
  return {
    version: row.version,
    left_url: row.left_url,
    right_url: row.right_url,
    left_date: row.left_date,
    right_date: row.right_date,
    left_title: row.left_title,
    right_title: row.right_title,
    same_story: row.same_story ? "True" : "False",
    marked_on: row.marked_on,
    note: row.note,
  };
}

export function parseHoldoutCsvRow(row: Record<string, string | undefined>): SimilarityHoldoutPair {
  const rawVersion = row.version ?? "";
  return createSimilarityHoldoutPair({
    ...(rawVersion === "" ? {} : { version: rawVersion }),
    left_url: row.left_url ?? "",
    right_url: row.right_url ?? "",
    left_date: row.left_date ?? "",
    right_date: row.right_date ?? "",
    left_title: row.left_title ?? "",
    right_title: row.right_title ?? "",
    same_story: parseHoldoutMarkCell(row.same_story ?? ""),
    marked_on: row.marked_on ?? "",
    note: row.note ?? "",
  });
}
