/** What did the named published days say about each side of the named pairs? */
import { z } from "zod";
import { measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import type { MatrixCase, NearLinePairKeys } from "./declare-canary-matrix";
import { decodeUtf8 } from "./read-similarity-config";

const PublishedDay = z.object({ date: z.iso.date(), items: z.array(z.object({
  item_id: z.string().optional(), source_url: z.string(), title: z.string(), summary: z.string(),
  published_at: z.string().nullable(),
})) });
export type PublishedDay = z.infer<typeof PublishedDay>;
export type PublishedSides = Pick<MatrixCase, "left" | "right">;

export async function readPublishedDay(repoRoot: string, date: string): Promise<PublishedDay | null> {
  const path = `frontend/public/digest/${date.replaceAll("-", "/")}/digest.json`;
  let bytes: Buffer;
  try { bytes = await readCouncilFile(repoRoot, path); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
  return PublishedDay.parse(JSON.parse(decodeUtf8(bytes)));
}

/**
 * Each pair's two sides as published by its day, looking back over the draw's window. A later day's text wins, as it
 * did for the draw. A missing side is refused rather than replaced or dropped.
 */
export async function findPublishedSides(
  pairs: readonly NearLinePairKeys[], windowHours: number, readDay: (date: string) => Promise<PublishedDay | null>,
): Promise<Map<string, PublishedSides>> {
  const days = new Map<string, Promise<PublishedDay | null>>();
  const back = Math.ceil(windowHours / 24);
  const found = new Map<string, PublishedSides>();
  const windows = new Map<string, Map<string, PublishedSides["left"]>>();
  for (const pair of pairs) {
    let side = windows.get(pair.date);
    if (side === undefined) {
      side = new Map();
      for (let offset = back; offset >= 0; offset--) {
        const date = new Date(Date.parse(`${pair.date}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
        if (!days.has(date)) days.set(date, readDay(date));
        const day = await days.get(date)!;
        if (day === null) continue;
        if (day.date !== date) throw new Error(`Published day ${date} holds another date`);
        for (const { source_url, title, summary, published_at } of day.items) {
          side.set(measureBytes(Buffer.from(source_url)).sha256, { summary, title, published_at });
        }
      }
      windows.set(pair.date, side);
    }
    const left = side.get(pair.left_url_key);
    const right = side.get(pair.right_url_key);
    if (!left?.summary.trim() || !right?.summary.trim()) {
      throw new Error(`No published summary for both sides of pair ${pair.pair_key} of ${pair.date}`);
    }
    found.set(pair.pair_key, { left, right });
  }
  return found;
}
