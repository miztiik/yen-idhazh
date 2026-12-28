/** What of a model's words does the reader see, while they arrive and once they are all in? */
import { withoutAddresses } from "./find-address";
import { CITATION_MARK, markedNumbers, STORY_CREDIT } from "./find-citations";

// The page shows paragraphs and lists as text, so headings, emphasis and link targets are dropped.
const LINK = /\[(?!\s*(?:(?:story|stories)\s+)?\d)([^\]\n]*)\]\([^)\n]*\)/giu;
const HEADING = /^[ \t]*#{1,6}[ \t]+/gmu;
const EMPHASIS = /\*\*|__|`/gu;

/** Half a word may be half an address, and an open bracket half a citation. */
function holdBack(written: string): string {
  const whole = written.replace(/\S+$/u, "");
  const open = whole.lastIndexOf("[");
  return open > whole.lastIndexOf("]") ? whole.slice(0, open) : whole;
}

/** `stories` is how many the model read; a citation of any other is dropped. */
export function showAnswer(written: string, stories: number, complete = true): string {
  const plain = (complete ? written : holdBack(written))
    .replace(LINK, "$1").replace(HEADING, "").replace(EMPHASIS, "").replace(STORY_CREDIT, "");
  return withoutAddresses(plain)
    .replace(CITATION_MARK, (_, list: string) =>
      markedNumbers(list).filter(number => number >= 1 && number <= stories).map(number => `[${number}]`).join(""))
    .replace(/[^\S\n]{2,}/gu, " ")
    .replace(/ ([.,;:!?])/gu, "$1")
    .trim();
}
