/** What did the run before this one save that this run may keep? */
import { readFile } from "node:fs/promises";
import { PreviousTopicMapSchema, TopicMapSchema, type PreviousTopicMap } from "./declare-topic-contracts";

export async function readPreviousMap(file: string, log: (message: string) => void): Promise<PreviousTopicMap | null> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    log("No saved map, so the topics are fitted from scratch");
    return null;
  }
  const saved = TopicMapSchema.safeParse(JSON.parse(raw));
  if (!saved.success) {
    log("The saved map has another format, so the topics are fitted again");
    return null;
  }
  const map = saved.data;
  return PreviousTopicMapSchema.parse(Object.fromEntries(
    Object.keys(PreviousTopicMapSchema.shape).map(key => [key, map[key as keyof typeof map]])));
}
