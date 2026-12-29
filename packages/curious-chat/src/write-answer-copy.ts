/** What does copying an answer put on the clipboard? */

export interface CopiedSource {
  title: string;
  source_name: string;
  url: string;
}

/**
 * The shown words, each citation renumbered as the page numbers it, then the stories in that order,
 * so the first is [1]. `order` holds each story's number in the answer, in the order listed.
 */
export function writeAnswerCopy(
  answer: string, order: readonly number[], sources: readonly CopiedSource[],
): string {
  const words = answer.replace(/\[(\d{1,3})\]/gu, (_, number: string) => `[${order.indexOf(Number(number)) + 1}]`);
  const listed = sources.map(({ title, source_name, url }, at) => `[${at + 1}] ${title} (${source_name}) ${url}`);
  return [words, listed.join("\n")].filter(Boolean).join("\n\n");
}
