/** Open exactly today's digest and the UTC dates reached by the configured article window. */
import { SlugSchema } from "@idhazh/common-contracts";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { UtcDay } from "./declare-similarity-preparation";
import { decodeUtf8 } from "./read-similarity-config";
import { SPACE } from "./similarity-unicode";

const ProseCharacter = new RegExp(`[^${SPACE}\\x00-\\x1f\\x7f]`, "u");
const Item = z.object({
  item_id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/),
  title: z.string().min(1).refine(title => [...title].length <= 500),
  summary: z.string().regex(ProseCharacter),
  source_url: z.string().max(2048).regex(/^https?:\/\/[^\s"'<>\\]+$/),
  source_name: z.string().min(1),
  published_at: z.iso.datetime({ precision: 0 }).refine(at => UtcDay.safeParse(at.slice(0, 10)).success).nullable().default(null),
});
const Day = z.object({
  date: UtcDay,
  items: z.array(Item),
  embeddings: z.object({
    model_id: SlugSchema,
    dimensions: z.int().positive(),
    dtype: z.literal("int8"),
    vectors: z.record(z.string(), z.string()).default({}),
  }).nullable().default(null),
});
export type DigestDay = z.infer<typeof Day>;
export type DigestItem = z.infer<typeof Item>;

export function utcDaysBefore(date: string, days: number): string[] {
  const day = new Date(`${date}T00:00:00Z`);
  return Array.from({ length: days }, () => {
    day.setUTCDate(day.getUTCDate() - 1);
    return UtcDay.parse(day.toISOString().slice(0, 10));
  });
}

export async function readSimilarityDay(digestRoot: string, date: string): Promise<DigestDay | undefined> {
  let bytes: Buffer;
  try { bytes = await readCouncilFile(digestRoot, `${date.replaceAll("-", "/")}/digest.json`); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const day = Day.parse(JSON.parse(decodeUtf8(bytes)));
  if (day.date !== date) throw new Error("Similarity corpus date differs from its published slot");
  return day;
}
