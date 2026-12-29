/** Which paragraphs, lists and citations does a shown answer hold? */

/** Words, then the numbers of the stories cited after them. */
export interface AnswerSpan {
  text: string;
  cites: number[];
}

export interface AnswerBlock {
  /** True for a list, whose lines are its items; else one paragraph of one line. */
  list: boolean;
  lines: AnswerSpan[][];
}

/** The bullet or number that opens a list item. */
export const LIST_ITEM = /^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/u;

function readSpans(line: string): AnswerSpan[] {
  const parts = line.split(/\[(\d{1,3})\]/u);
  const spans: AnswerSpan[] = [{ text: parts[0]!, cites: [] }];
  for (let at = 1; at < parts.length; at += 2) {
    const cites = spans.at(-1)!.cites;
    if (!cites.includes(Number(parts[at]))) cites.push(Number(parts[at]));
    if (parts[at + 1]) spans.push({ text: parts[at + 1]!, cites: [] });
  }
  return spans.filter(span => span.text !== "" || span.cites.length > 0);
}

/** `shown` carries each citation as "[n]", as `showAnswer` writes it. */
export function layOutAnswer(shown: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  for (const line of shown.split("\n")) {
    const list = LIST_ITEM.test(line);
    const spans = readSpans(line.replace(LIST_ITEM, ""));
    if (spans.length === 0) continue;
    const last = blocks.at(-1);
    if (list && last?.list) last.lines.push(spans);
    else blocks.push({ list, lines: [spans] });
  }
  return blocks;
}
