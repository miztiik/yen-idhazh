/** What do the published days say for the stories a tree question names? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { decodeUtf8 } from "./read-similarity-config";

const Day = z.object({ date: z.iso.date(), items: z.array(z.object({
  source_url: z.string().min(1), title: z.string(), summary: z.string(),
})) });

/** Only the days the subjects name are read; a story its day no longer holds is left out. */
export async function readTreeCaseTexts(root: string, subjects: readonly { story_key: string; day: string }[]) {
  const wanted = new Set(subjects.map(subject => subject.story_key));
  const texts = new Map<string, { headline: string; summary: string }>();
  for (const day of [...new Set(subjects.map(subject => subject.day))].sort()) {
    let bytes: Buffer;
    try { bytes = await readCouncilFile(root, `frontend/public/digest/${day.replaceAll("-", "/")}/digest.json`); }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
      throw error;
    }
    const published = Day.parse(JSON.parse(decodeUtf8(bytes)));
    if (published.date !== day) throw new Error("A published day differs from its slot");
    for (const item of published.items) {
      const key = createHash("sha256").update(item.source_url).digest("hex");
      if (wanted.has(key)) texts.set(key, { headline: item.title, summary: item.summary });
    }
  }
  return texts;
}
