/** What does copying an answer put on the clipboard? */
import { withoutCitations } from "./find-citations";

export interface CopiedSource {
  title: string;
  source_name: string;
  url: string;
}

/** The shown words without their citations, then each listed story under its number on the page. */
export function writeAnswerCopy(answer: string, sources: readonly CopiedSource[]): string {
  const listed = sources.map(({ title, source_name, url }, at) => `${at + 1}. ${title} (${source_name}) ${url}`);
  return [withoutCitations(answer), listed.join("\n")].filter(Boolean).join("\n\n");
}
