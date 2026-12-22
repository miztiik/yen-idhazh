/** Which publication fields identify a previously published item? */
import { z } from "zod";
import { DateStampSchema, DigestItemIdSchema, SchemaVersionSchema, Sha256Schema } from "./primitives";

export const PUBLISHED_ROW_SCHEMA_VERSION = "2026-09-12T18:40" as const;
export const PublishedRowSchema = z.object({
  version: SchemaVersionSchema, url_key: Sha256Schema,
  published_on: DateStampSchema, item_id: DigestItemIdSchema,
});
export type PublishedRow = z.infer<typeof PublishedRowSchema>;
export const PublishedRowContract = {
  schema: PublishedRowSchema, schemaVersion: PUBLISHED_ROW_SCHEMA_VERSION,
} as const;

// backend/idhazh/contracts/seen.py owns the row. PublishedRowSchema above strips an unknown key and needs a
// stamp, which the model refuses and supplies; this is the exact copy, for code that rewrites rows.
export const StrictPublishedRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(PUBLISHED_ROW_SCHEMA_VERSION),
  url_key: Sha256Schema,
  published_on: DateStampSchema,
  item_id: DigestItemIdSchema,
}).meta({
  version: PUBLISHED_ROW_SCHEMA_VERSION,
  changelog: [
    { version: PUBLISHED_ROW_SCHEMA_VERSION, change: "item_id accepts a second shape: sixteen Crockford base32 symbols." },
    { version: "2026-09-08", change: "Named the day file instead of the flat state/published.csv." },
    { version: "2026-08-26", change: "Removed canonical_url." },
    { version: "2026-08-22T11:00", change: "Initial shape: the address, the day it ran, and the item it ran as." },
  ],
});
export const StrictPublishedRowContract = {
  schema: StrictPublishedRowSchema, schemaVersion: PUBLISHED_ROW_SCHEMA_VERSION,
} as const;
