/** Which short passages of a story can one claim be checked against? */
import { splitSentences } from "./split-sentences";

/**
 * A story's text is its title, its source and day, then its summary. Each passage is the title or one
 * sentence with the one before it, under the source and day, which hold the dates a claim states.
 */
export function splitPassages(storyText: string): string[] {
  const [title = "", byline = "", ...summary] = storyText.split("\n");
  const sentences = splitSentences(summary.join(" "));
  const headline = /[.!?]$/u.test(title) ? title : `${title}.`;
  const passages = [title, ...sentences.map((sentence, at) => `${at > 0 ? sentences[at - 1] : headline} ${sentence}`)];
  return byline ? passages.map(passage => `${byline}: ${passage}`) : passages;
}
