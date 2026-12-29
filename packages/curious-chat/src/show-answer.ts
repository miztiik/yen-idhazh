/** What of a model's words does the reader see, while they arrive and once they are all in? */
import { withoutAddresses } from "./find-address";
import { CITATION_MARK, markedNumbers, STORY_CREDIT } from "./find-citations";

// The page shows paragraphs and lists as text, so headings, emphasis and link targets are dropped.
const LINK = /\[(?!\s*(?:(?:story|stories)\s+)?\d)([^\]\n]*)\]\([^)\n]*\)/giu;
const HEADING = /^[ \t]*#{1,6}[ \t]+/gmu;
const EMPHASIS = /\*\*|__|`/gu;
// A small model often opens by talking about answering, as in "Okay, here's my response:".
const OPENER = /^\s*(?:(?:(?:okay|ok|sure|certainly|alright|great|absolutely)[,!]|let['\u2019]s (?:proceed|begin|start|move on|dive in))[^.:\n]*[.:]|here(?:['\u2019]s| is| are)\b[^.:\n]*\b(?:response|answer|summary)\b[^.:\n]*:)\s*/iu;
const OPENING = /^\s*(?:(?:okay|ok|sure|certainly|alright|great|absolutely)[,!]|let['\u2019]s\b|here(?:['\u2019]s| is| are)\b)[^.:\n]*$/iu;

/** Half a word may be half an address, and an open bracket half a citation. */
function holdBack(written: string): string {
  const whole = written.replace(/\S+$/u, "");
  if (OPENING.test(whole)) return "";
  const open = whole.lastIndexOf("[");
  return open > whole.lastIndexOf("]") ? whole.slice(0, open) : whole;
}

/** An answer that is nothing but an opener is kept whole, so something shows. */
function withoutOpener(text: string, complete: boolean): string {
  const rest = text.replace(OPENER, "");
  return rest.trim() || !complete ? rest : text;
}

/** `stories` is how many the model read; a citation of any other is dropped. */
export function showAnswer(written: string, stories: number, complete = true): string {
  const plain = withoutOpener(complete ? written : holdBack(written), complete)
    .replace(LINK, "$1").replace(HEADING, "").replace(EMPHASIS, "").replace(STORY_CREDIT, "");
  return withoutAddresses(plain)
    .replace(CITATION_MARK, (_, list: string) =>
      markedNumbers(list).filter(number => number >= 1 && number <= stories).map(number => `[${number}]`).join(""))
    .replace(/[^\S\n]{2,}/gu, " ")
    .replace(/ ([.,;:!?])/gu, "$1")
    .trim();
}
