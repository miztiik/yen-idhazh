/** Which newsroom runs each configured feed? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SourcesCatalogSchema } from "@idhazh/common-contracts/config-files/sources-catalog";

export type NewsroomOf = (sourceId: string) => string;

/** Feeds of one publisher are one newsroom. A feed with no publisher, or not listed, is its own. */
export function mapFeedNewsrooms(
  feeds: readonly { id: string; publisher_id: string | null }[],
): NewsroomOf {
  const newsrooms = new Map(feeds.map(feed => [feed.id, feed.publisher_id ?? feed.id]));
  return sourceId => newsrooms.get(sourceId) ?? sourceId;
}

export async function readFeedNewsrooms(configDir: string): Promise<NewsroomOf> {
  const catalog = SourcesCatalogSchema.parse(
    JSON.parse(await readFile(join(configDir, "sources.json"), "utf8")),
  );
  // A feed retired since an earlier day still published that day's stories.
  return mapFeedNewsrooms([...catalog.feeds, ...catalog.retired]);
}
