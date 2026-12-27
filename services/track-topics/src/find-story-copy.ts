/** Is a story's text already counted among earlier stories, so it adds no vote? */
import { createHash } from "node:crypto";

export const markText = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Keeps the stories whose text no earlier one holds, adding each kept text to `earlier`. */
export function keepFirstTexts<Item extends { text_sha: string }>(stories: readonly Item[], earlier: Set<string>): Item[] {
  return stories.filter(story => {
    if (earlier.has(story.text_sha)) return false;
    earlier.add(story.text_sha);
    return true;
  });
}
