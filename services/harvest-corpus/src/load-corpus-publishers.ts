/** Resolve the reviewed publisher for each feed from the committed source catalog. */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { SlugSchema } from "@idhazh/common-contracts";
import { CorpusFault } from "./declare-corpus-contracts";
import { resolvePrivatePath } from "./write-corpus-parts";

const FeedPublisherSchema = z.object({
  id: SlugSchema,
  publisher_id: SlugSchema.nullable().default(null),
});
const SourceCatalogSchema = z.object({
  feeds: z.array(FeedPublisherSchema),
  retired: z.array(FeedPublisherSchema).default([]),
  publishers: z.array(z.object({ id: SlugSchema })).default([]),
});

export async function loadCorpusPublishers(root: string, signal: AbortSignal): Promise<ReadonlyMap<string, string | null>> {
  const path = await resolvePrivatePath(root, "config/sources.json");
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, { encoding: "utf8", signal }));
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SyntaxError || (error instanceof Error && "code" in error)) {
      throw new CorpusFault("invalid_input");
    }
    throw error;
  }
  const result = SourceCatalogSchema.safeParse(raw);
  if (!result.success) throw new CorpusFault("invalid_input");
  const { feeds, retired, publishers } = result.data;
  const known = new Set(publishers.map(publisher => publisher.id));
  if (known.size !== publishers.length) throw new CorpusFault("invalid_input");
  const byFeed = new Map<string, string | null>();
  for (const { id, publisher_id } of [...feeds, ...retired]) {
    if (byFeed.has(id) || (publisher_id !== null && !known.has(publisher_id))) {
      throw new CorpusFault("invalid_input");
    }
    byFeed.set(id, publisher_id);
  }
  return byFeed;
}
