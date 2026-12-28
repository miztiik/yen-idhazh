/** In which order does an answer first cite its stories? */
import type { CheckedSentence } from "./check-answer";

/**
 * The cited story numbers of the prompt, in the order the answer first cites them. A reader sees
 * the first as [1], whatever place the story had in the prompt.
 */
export function orderCitedStories(sentences: readonly Pick<CheckedSentence, "cites">[]): number[] {
  return [...new Set(sentences.flatMap(sentence => sentence.cites))];
}
