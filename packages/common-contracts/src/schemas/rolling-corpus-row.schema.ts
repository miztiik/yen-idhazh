/** Which fields does one article row in a named rolling-corpus part hold? */
import { z } from "zod";
import { Sha256Schema, SlugSchema } from "./primitives";
import { RecordedInstantSchema } from "./recorded-instant.schema";

export const ROLLING_CORPUS_VERSION = "2026-12-30";
export const SCORED_CORPUS_ROW_VERSION = "2026-12-31";
// The named-part format's stamp and changelog; the harvester's rotation credit carries the same ones.
export const ROLLING_CORPUS_FORMAT = {
  version: ROLLING_CORPUS_VERSION,
  readCompatibility: "Read named parts or migrate the original manifest-listed JSONL parts.",
  changelog: [{ version: ROLLING_CORPUS_VERSION, change: "Store editable named parts and allow URL-free articles." }],
};
export const CorpusTextSchema = z.string().refine(value => value.trim().length > 0, "Corpus text must not be blank");
const ArticleFields = z.strictObject({
  url_key: Sha256Schema.length(64).nullable(),
  captured_at: RecordedInstantSchema.nullable(),
  admitted_at: RecordedInstantSchema,
  text: CorpusTextSchema,
  truncated: z.boolean().nullable(),
  publisher_id: SlugSchema.nullable(),
});
const LegacyRollingCorpusRowSchema = ArticleFields.extend({
  version: z.literal(ROLLING_CORPUS_VERSION),
  substance_share: z.number().min(0).max(1).nullable(),
});
const ScoredCorpusRowSchema = ArticleFields.extend({
  version: z.literal(SCORED_CORPUS_ROW_VERSION),
  substance_score: z.number().finite().nullable(),
});
export const RollingCorpusRowSchema = z.discriminatedUnion("version", [
  LegacyRollingCorpusRowSchema, ScoredCorpusRowSchema,
]).meta({
  version: SCORED_CORPUS_ROW_VERSION,
  readCompatibility: "Accept earlier named-slot rows with their original share and no invented score.",
  changelog: [
    { version: SCORED_CORPUS_ROW_VERSION, change: "Store the planner's measured substance score when available." },
    ...ROLLING_CORPUS_FORMAT.changelog,
  ],
});
export type RollingCorpusRow = z.infer<typeof RollingCorpusRowSchema>;
export type ScoredCorpusRow = z.infer<typeof ScoredCorpusRowSchema>;
