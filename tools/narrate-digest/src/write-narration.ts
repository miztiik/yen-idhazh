/** What does the narrator read aloud for one story? */
import type { Story } from "./select-stories";

// A heading without its own stop would run into the next sentence.
const asSentence = (text: string) => {
  const trimmed = text.trim();
  return /[.!?]["'\u201d\u2019)]?$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

export function writeNarration(story: Pick<Story, "section_name" | "title" | "summary">): string {
  return [asSentence(story.section_name), asSentence(story.title), story.summary.replace(/\s+/g, " ").trim()].join(" ");
}
