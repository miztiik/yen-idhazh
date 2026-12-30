/** Which paragraphs and lists does a shown answer hold? */
import { withoutCitations } from "./find-citations";

export interface AnswerBlock {
  /** True for a list, whose lines are its items; else one paragraph or heading of one line. */
  list: boolean;
  /** Set for a section heading. */
  heading?: true;
  /** The first item's number; unset for bullets and paragraphs. */
  start?: number;
  lines: string[];
}

/** The bullet or number that opens a list item. */
export const LIST_ITEM = /^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/u;
const NUMBERED = /^\s*(\d{1,2})[.)]\s+/u;
/** A section heading as a shown answer writes it: it states nothing, so it is neither checked nor cited. */
export const HEADING_LINE = /^### (.*)$/u;

/** The citations a shown answer carries are not drawn. */
export function layOutAnswer(shown: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  for (const line of withoutCitations(shown).split("\n")) {
    const heading = HEADING_LINE.exec(line)?.[1]?.trim();
    if (heading) {
      blocks.push({ list: false, heading: true, lines: [heading] });
      continue;
    }
    const list = LIST_ITEM.test(line);
    const number = NUMBERED.exec(line)?.[1];
    const words = line.replace(LIST_ITEM, "").trim();
    if (words === "") continue;
    const last = blocks.at(-1);
    if (list && last?.list && (last.start === undefined) === (number === undefined)) last.lines.push(words);
    else blocks.push({ list, ...(number === undefined ? {} : { start: Number(number) }), lines: [words] });
  }
  return blocks;
}
