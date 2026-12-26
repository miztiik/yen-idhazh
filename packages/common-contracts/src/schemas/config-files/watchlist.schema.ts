/** Which organisations and running subjects may config/watchlist.json follow by name? */
import { z } from "zod";
import { NonEmptySchema, SchemaVersionSchema, SlugSchema, UrlSchema, reject } from "../primitives";
import { LifecycleSchema } from "../source.schema";

export const WATCHLIST_CHECK_VERSION = "2026-12-26";

const EntityFeed = LifecycleSchema.safeExtend({
  id: SlugSchema, title: NonEmptySchema, url: UrlSchema, tier: z.int().positive(),
}).strict();

const Entity = LifecycleSchema.safeExtend({
  id: SlugSchema,
  display_name: NonEmptySchema,
  kind: z.enum(["organisation", "subject"]),
  aliases: z.array(z.string()),
  cik: z.string().regex(/^[0-9]{10}$/).nullable(),
  feeds: z.array(EntityFeed),
}).strict().refine((entity) => entity.kind === "organisation" || entity.cik === null, {
  path: ["cik"], message: "a cik belongs to an organisation, never to a subject",
});

const Edgar = z.strictObject({
  enabled: z.boolean(),
  contact_email: z.string().regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/).nullable(),
  requests_per_second: z.int().min(1).max(10),
  submissions_url_template: z.string(),
  company_tickers_url: UrlSchema,
}).refine((edgar) => !edgar.enabled || edgar.contact_email !== null, {
  path: ["contact_email"], message: "EDGAR requires a declared contact_email before it may be enabled",
});

export const WatchlistSchema = z.strictObject({
  version: SchemaVersionSchema,
  entities: z.array(Entity),
  edgar: Edgar,
}).superRefine(({ entities }, ctx) => {
  const distinct = (values: readonly string[]) => new Set(values).size === values.length;
  if (!distinct(entities.map((entity) => entity.id))) reject(ctx, "entity ids must be distinct", ["entities"]);
  if (!distinct(entities.flatMap((entity) => entity.feeds.map((feed) => feed.id)))) {
    reject(ctx, "entity feed ids must be distinct across the watchlist", ["entities"]);
  }
  if (!distinct(entities.flatMap((entity) => entity.cik ?? []))) reject(ctx, "a CIK may name only one entity", ["entities"]);
}).meta({
  version: WATCHLIST_CHECK_VERSION,
  readCompatibility: "Holds the committed config/watchlist.json.",
  changelog: [{ version: WATCHLIST_CHECK_VERSION, change: "Declare every field the committed file names." }],
});

export type Watchlist = z.infer<typeof WatchlistSchema>;
