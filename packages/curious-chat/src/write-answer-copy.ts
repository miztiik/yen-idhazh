/** What does copying an answer put on the clipboard? */

export interface CopiedSentence {
  text: string;
  /** The numbers the page shows beside it. */
  cites: readonly number[];
}

export interface CopiedSource {
  title: string;
  source_name: string;
  url: string;
}

/** The shown words with their numbers, then the stories in number order, so the first is [1]. */
export function writeAnswerCopy(
  paragraphs: readonly (readonly CopiedSentence[])[], sources: readonly CopiedSource[],
): string {
  const words = paragraphs.map(sentences =>
    sentences.map(({ text, cites }) => [text, ...cites.map(number => `[${number}]`)].join(" ")).join(" "));
  const listed = sources.map(({ title, source_name, url }, at) => `[${at + 1}] ${title} (${source_name}) ${url}`);
  return [words.join("\n"), listed.join("\n")].filter(Boolean).join("\n\n");
}
