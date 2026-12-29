/** How does a model name the story it took something from? */

const NUMBER_LIST = String.raw`\d{1,3}(?:\s*(?:,|;|&|and)\s*\d{1,3})*`;
/** "[2]", "[1, 3]" or "[story 2]"; the first group holds the numbers. */
export const CITATION_MARK = new RegExp(String.raw`\[\s*(?:(?:story|stories)\s+)?(${NUMBER_LIST})\s*\]`, "giu");

// A story's credit as the prompt writes it, "Mint, 25 December 2026" or "December 25, 2026", which a model copies.
const CREDIT_DAY = String.raw`,\s*(?:\d{1,2} \p{Lu}\p{Ll}+|\p{Lu}\p{Ll}+ \d{1,2},) \d{4}`;
export const STORY_CREDIT = new RegExp(
  String.raw`\s*\([^()]*${CREDIT_DAY}\)|^[^.!?()\n]{1,60}${CREDIT_DAY}\s+[\u2013\u2014-]\s+`, "gmu");

export const markedNumbers = (list: string) => list.match(/\d+/gu)!.map(Number);

/** A shown answer's words without its "[n]" citations, for a reader who gets the stories as a list. */
export const withoutCitations = (shown: string) =>
  shown.replace(/^(?:\[\d{1,3}\])+[^\S\n]*|[^\S\n]*\[\d{1,3}\]/gmu, "");
