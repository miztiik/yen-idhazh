/** What did the retired Python plan record the first time it saw an address? */
import { z } from "zod";
import { RunIdSchema, SchemaVersionSchema, Sha256Schema, TimestampSchema } from "./primitives";

// backend/idhazh/contracts/seen.py owns this row; this is its hand copy, held in step by
// test_native_typescript_bindings.py.
export const SEEN_ROW_VERSION = "2026-08-31" as const;

export const SeenRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(SEEN_ROW_VERSION),
  url_key: Sha256Schema,
  first_seen_at: TimestampSchema,
  first_seen_run: RunIdSchema,
}).meta({
  version: SEEN_ROW_VERSION,
  changelog: [
    {
      version: SEEN_ROW_VERSION,
      change: "Removed canonical_url.",
      why: "Nothing on the read path opened it, and it doubled the row for no reader.",
    },
    {
      version: "2026-08-22T11:00",
      change: "Initial shape: the address, when we first saw it, and the run that saw it.",
      why: "An undated article has no age we can trust.",
    },
  ],
});
export type SeenRow = z.infer<typeof SeenRowSchema>;
export const SeenRowContract = { schemaVersion: SEEN_ROW_VERSION, schema: SeenRowSchema } as const;
