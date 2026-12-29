/** What does copying an answer put on the clipboard? */
import { withoutEmphasis } from "./emphasis";
import { withoutCitations } from "./find-citations";

export interface CopiedSource {
  title: string;
  source_name: string;
  url: string;
}

/** The shown words without their citations and emphasis marks, then each listed story under its number. */
export function writeAnswerCopy(answer: string, sources: readonly CopiedSource[]): string {
  const listed = sources.map(({ title, source_name, url }, at) => `${at + 1}. ${title} (${source_name}) ${url}`);
  return [withoutEmphasis(withoutCitations(answer)), listed.join("\n")].filter(Boolean).join("\n\n");
}
