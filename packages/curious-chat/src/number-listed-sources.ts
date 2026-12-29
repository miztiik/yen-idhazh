/** Which numbers on the source list stand for these story numbers of the prompt? */

/** `listed` holds the listed stories' prompt numbers, in list order; an unlisted story has no number. */
export function numberListedSources(stories: readonly number[], listed: readonly number[]): number[] {
  return stories.map(story => listed.indexOf(story) + 1).filter(Boolean).sort((a, b) => a - b);
}
