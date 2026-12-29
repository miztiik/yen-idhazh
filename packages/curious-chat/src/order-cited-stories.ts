/** In which order does a shown answer first cite its stories? */

/**
 * The cited story numbers of the prompt, in the order the answer first cites them. A reader sees
 * the first as [1], whatever place the story had in the prompt.
 */
export function orderCitedStories(shown: string): number[] {
  return [...new Set([...shown.matchAll(/\[(\d{1,3})\]/gu)].map(mark => Number(mark[1])))];
}
