/** How many words fit at the extraction token cap? */

export const TOKENS_PER_WORD_AT_THE_CUT = 1.3628;

export function wordsAtTokenCap(capTokens: number): number {
  return Math.trunc(capTokens / TOKENS_PER_WORD_AT_THE_CUT);
}
