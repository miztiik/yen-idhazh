/** Open only the named published days the original draw can reach. */
import { z } from "zod";
import { measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { decodeUtf8 } from "./read-similarity-config";

const Day = z.object({ date: z.iso.date(), items: z.array(z.object({
  source_url: z.string().max(2048).regex(/^https?:\/\/[^\s"'<>\\]+$/),
  summary: z.string(),
})) });

export async function readSimilaritySummaries(root: string, date: string, hours: number, keys: Set<string>) {
  const summary = new Map<string, string>();
  const today = new Date(`${date}T00:00:00Z`);
  const back = Math.ceil(hours / 24);
  const read = async (day: string) => {
    let bytes: Buffer;
    try { bytes = await readCouncilFile(root, `frontend/public/digest/${day.replaceAll("-", "/")}/digest.json`); }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }
    const payload = Day.parse(JSON.parse(decodeUtf8(bytes)));
    if (payload.date !== day) throw new Error("Similarity corpus day differs from its published slot");
    for (const item of payload.items) {
      const key = measureBytes(Buffer.from(item.source_url)).sha256;
      if (keys.has(key)) summary.set(key, item.summary);
    }
  };
  for (let offset = 1; offset <= back; offset++) {
    const earlier = new Date(today);
    earlier.setUTCDate(today.getUTCDate() - offset);
    await read(earlier.toISOString().slice(0, 10));
  }
  await read(date);
  return summary;
}
