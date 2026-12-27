/** What may the authored feed catalog in config/sources.json declare? */
import { z } from "zod";
import { NonEmptySchema, SchemaVersionSchema, SlugSchema, UrlSchema, reject } from "../primitives";
import { LifecycleSchema, SourceConfigSchema } from "../source.schema";

export const SOURCES_CATALOG_CHECK_VERSION = "2026-12-26";

const CatalogFeed = SourceConfigSchema.strict();
/** An aggregator's vote about an address already in the pool; it never discovers a story. */
const SalienceFeed = LifecycleSchema.safeExtend({ id: SlugSchema, title: NonEmptySchema, url: UrlSchema }).strict();
const Publisher = z.strictObject({ id: SlugSchema, display_name: NonEmptySchema });

export const SourcesCatalogSchema = z.strictObject({
  version: SchemaVersionSchema,
  feeds: z.array(CatalogFeed),
  salience: z.array(SalienceFeed),
  retired: z.array(CatalogFeed),
  publishers: z.array(Publisher),
}).superRefine((catalog, ctx) => {
  for (const [index, feed] of catalog.feeds.entries()) {
    if (feed.status === "retired") reject(ctx, `retired feed ${feed.id} belongs in \`retired\`, not \`feeds\``, ["feeds", index]);
  }
  for (const [index, feed] of catalog.retired.entries()) {
    if (feed.status !== "retired") reject(ctx, `feed ${feed.id} sits in \`retired\` without a retired status`, ["retired", index]);
  }
  const known = [...catalog.feeds, ...catalog.retired];
  const distinct = (values: readonly string[]) => new Set(values).size === values.length;
  if (!distinct([...known, ...catalog.salience].map((feed) => feed.id))) {
    reject(ctx, "feed ids must be distinct across feeds, retired and salience");
  }
  if (!distinct(known.map((feed) => feed.url))) reject(ctx, "feed urls must be distinct across feeds and retired");
  const publishers = catalog.publishers.map((publisher) => publisher.id);
  if (!distinct(publishers)) reject(ctx, "publisher ids must be distinct", ["publishers"]);
  for (const feed of known) {
    if (feed.publisher_id !== null && !publishers.includes(feed.publisher_id)) {
      reject(ctx, `feed ${feed.id}: publisher_id must reference a defined publisher`, ["publishers"]);
    }
  }
}).meta({
  version: SOURCES_CATALOG_CHECK_VERSION,
  readCompatibility: "Holds the committed config/sources.json.",
  changelog: [{ version: SOURCES_CATALOG_CHECK_VERSION, change: "Declare the whole catalog the committed file names." }],
});

export type SourcesCatalog = z.infer<typeof SourcesCatalogSchema>;
