/** Which extraction cap and feed labels the summary-input panel reads. */
import { z } from "zod";
import { AppConfigJsonSchema } from "./app-config.schema";

const DEFAULT_TRUNCATION_CAP_TOKENS =
  AppConfigJsonSchema.$defs.ExtractConfig.properties.truncation_cap_tokens.default;
const SOURCE_FEED_ID_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$";

export const ExtractCapProjectionSchema = z.object({
  extract: z.object({
    truncation_cap_tokens: z.number().int().min(256).default(DEFAULT_TRUNCATION_CAP_TOKENS),
  }).default({ truncation_cap_tokens: DEFAULT_TRUNCATION_CAP_TOKENS }),
});

const FeedNameSchema = z.object({
  id: z.string().regex(new RegExp(SOURCE_FEED_ID_PATTERN)),
  title: z.string().min(1),
});

export const SourceFeedNamesProjectionSchema = z.object({
  feeds: z.array(FeedNameSchema),
  retired: z.array(FeedNameSchema).default([]),
}).superRefine(({ feeds, retired }, context) => {
  const ids = new Set<string>();
  for (const [list, entries] of [["feeds", feeds], ["retired", retired]] as const) {
    entries.forEach(({ id }, index) => {
      if (ids.has(id)) {
        context.addIssue({
          code: "custom",
          path: [list, index, "id"],
          message: `duplicate feed id ${id}`,
        });
      }
      ids.add(id);
    });
  }
});

export function extractCapTokensFromAppConfig(payload: unknown): number {
  return ExtractCapProjectionSchema.parse(payload).extract.truncation_cap_tokens;
}

export function parseSourceFeedNames(payload: unknown): Record<string, string> {
  const { feeds, retired } = SourceFeedNamesProjectionSchema.parse(payload);
  return Object.fromEntries([...feeds, ...retired].map(({ id, title }) => [id, title]));
}
