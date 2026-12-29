/** What does copying an answer put on the clipboard? */

export interface CopiedSource {
  title: string;
  source_name: string;
  url: string;
}

/** The shown words, then each listed story under the number the words use for it. */
export function writeAnswerCopy(
  answer: string, order: readonly number[], sources: readonly CopiedSource[],
): string {
  const listed = sources.map(({ title, source_name, url }, at) => `[${order[at]}] ${title} (${source_name}) ${url}`);
  return [answer, listed.join("\n")].filter(Boolean).join("\n\n");
}
