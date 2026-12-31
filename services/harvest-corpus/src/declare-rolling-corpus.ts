/** Which fields describe a stored article and the current rolling replacement allowance? */
import { RecordedInstantSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { CorpusRowSchema } from "./declare-corpus-contracts";

export const ROLLING_CORPUS_VERSION = "2026-12-30";
const format = {
  version: ROLLING_CORPUS_VERSION,
  readCompatibility: "Read named parts or migrate the original manifest-listed JSONL parts.",
  changelog: [{ version: ROLLING_CORPUS_VERSION, change: "Store editable named parts and allow URL-free articles." }],
};
export const RollingCorpusRowSchema = z.strictObject({
  version: z.literal(ROLLING_CORPUS_VERSION),
  url_key: Sha256Schema.length(64).nullable(),
  captured_at: RecordedInstantSchema.nullable(),
  admitted_at: RecordedInstantSchema,
  text: CorpusRowSchema.shape.text,
  truncated: z.boolean().nullable(),
  publisher_id: SlugSchema.nullable(),
  substance_share: z.number().min(0).max(1).nullable(),
}).meta(format);
export type RollingCorpusRow = z.infer<typeof RollingCorpusRowSchema>;

export const RotationCreditSchema = z.strictObject({
  version: z.literal(ROLLING_CORPUS_VERSION),
  accounted_at: RecordedInstantSchema,
  available: z.number().nonnegative(),
}).meta(format);
export type RotationCredit = z.infer<typeof RotationCreditSchema>;
