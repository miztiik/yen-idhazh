/** Which shared stories get a preview page, and what may its card draw, per config/share-previews.json? */
import { z } from "zod";
import { SchemaVersionSchema } from "../primitives";

export const SHARE_PREVIEWS_CONFIG_CHECK_VERSION = "2026-12-28";

export const SharePreviewsConfigSchema = z.strictObject({
  version: SchemaVersionSchema,
  /** The newest published days whose stories get a page. 0 writes none. */
  window_days: z.int().min(0).max(31).default(3),
  /** Distinct newsrooms a story needs when it is not one of the day's leads. */
  min_newsrooms: z.int().min(1).default(3),
  description_max_chars: z.int().min(40).max(1000).default(200),
  headline_max_lines: z.int().min(1).max(3).default(3),
  /** Width of one column of the card's day chart. Each choice divides 24 and leaves the labels room. */
  chart_hours_per_column: z.literal([2, 3, 4, 6]).default(3),
}).meta({
  version: SHARE_PREVIEWS_CONFIG_CHECK_VERSION,
  readCompatibility: "Holds the committed config/share-previews.json; an absent file reads as every default.",
  changelog: [{ version: SHARE_PREVIEWS_CONFIG_CHECK_VERSION, change: "Declare which stories get a preview page and how its card is drawn." }],
});

export type SharePreviewsConfig = z.infer<typeof SharePreviewsConfigSchema>;
