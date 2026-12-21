/** What the built-site gate writes beside the completed static tree. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, SchemaVersionSchema,
} from "./primitives";
import { PublicationEntryInputSchema, PUBLICATION_INVENTORY_VERSION } from "./publication-input.schema";

const changelog = [
  {
    version: "2026-10-03T13:33",
    change: "Use root-qualified entries as the only file list.",
    why: "Readers filter one list instead of keeping duplicate path lists in step.",
  },
  {
    version: "2026-10-03T13:24",
    change: "Include state-prefixed discovery paths in the shared files list.",
    why: "The static reader uses one list to discover public and feed-health files.",
  },
  {
    version: "2026-10-03T13:18",
    change: "Distinguish public files from named state files.",
    why: "Feed-health day files need named discovery without mixing the two data roots.",
  },
  {
    version: "2026-10-03T13:10",
    change: "Record bytes and items per file, with running publication totals.",
    why: "Weight and item counters read one named inventory instead of historical payloads.",
  },
  {
    version: "2026-10-03",
    change: "Declare published UTC days and public-root-relative file names.",
    why: "Static builds read a named inventory instead of walking an archive.",
  },
];

const ChangelogEntrySchema = z.strictObject({
  version: SchemaVersionSchema,
  change: z.string(),
  why: z.string(),
});

export const PublicationInventorySchema = z.strictObject({
  version: SchemaVersionSchema.default(PUBLICATION_INVENTORY_VERSION),
  changelog: z.array(ChangelogEntrySchema).optional(),
  dates: z.array(DateStampSchema),
  entries: z.array(PublicationEntryInputSchema).optional(),
  total_bytes: CountSchema.default(0),
  total_items: CountSchema.default(0),
});

export const PublicationInventoryDefaults = {
  version: PUBLICATION_INVENTORY_VERSION,
  changelog,
  dates: [],
  entries: [],
  total_bytes: 0,
  total_items: 0,
} satisfies z.input<typeof PublicationInventorySchema>;
