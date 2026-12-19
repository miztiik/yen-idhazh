/** Which publication fields identify a previously published item? */
import { z } from "zod";
import { DateStampSchema, DigestItemIdSchema, SchemaVersionSchema, Sha256Schema } from "./primitives";

export const PUBLISHED_ROW_SCHEMA_VERSION = "2026-09-12T18:40" as const;
export const PublishedRowSchema = z.object({
  version: SchemaVersionSchema, url_key: Sha256Schema,
  published_on: DateStampSchema, item_id: DigestItemIdSchema,
});
export type PublishedRow = z.infer<typeof PublishedRowSchema>;
