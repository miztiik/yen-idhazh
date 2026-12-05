/** Which committed operational bounds govern Top stories API requests and diagnostics? */
import { constants } from "node:buffer";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";

export const TOP_STORIES_CONFIG_VERSION = "2026-12-05" as const;
export const REPOSITORY_ROOT = new URL("../../../", import.meta.url);

export const TopStoriesLoggingConfigSchema = z.strictObject({
  level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]),
  max_event_bytes: PositiveCountSchema.max(65536),
});

export const TopStoriesServiceConfigSchema = z.strictObject({
  version: z.literal(TOP_STORIES_CONFIG_VERSION),
  max_request_bytes: PositiveCountSchema.max(constants.MAX_LENGTH - 1),
  max_items: PositiveCountSchema,
  max_clusters: PositiveCountSchema,
  body_read_timeout_ms: PositiveCountSchema.max(2 ** 31 - 1),
  logging: TopStoriesLoggingConfigSchema,
}).meta({
  version: TOP_STORIES_CONFIG_VERSION,
  readCompatibility: "current_only; operational bounds live separately from config/hono-server.json",
  changelog: [
    { version: TOP_STORIES_CONFIG_VERSION, change: "Declare Top stories operational request and logging bounds." },
  ],
});

export type TopStoriesServiceConfig = z.infer<typeof TopStoriesServiceConfigSchema>;

export async function loadTopStoriesConfig(
  path: string | URL = new URL("config/top-stories.json", REPOSITORY_ROOT),
): Promise<TopStoriesServiceConfig> {
  return TopStoriesServiceConfigSchema.parse(await Bun.file(path).json());
}
