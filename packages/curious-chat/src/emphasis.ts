/** Which words does an answer stress in bold or italics, and how are stray marks kept off the page? */

/** A bold span (group 1) or an italic one (group 2), neither edge of its words a space. */
export const EMPHASIS_SPAN = /\*\*(?=[^\s*])([^*\n]*?[^\s*])\*\*|\*(?=[^\s*])([^*\n]*?[^\s*])\*/gu;
// A full stop inside the marks would keep the sentence splitter from seeing the sentence end.
const STOP_INSIDE = /(\*{1,2})(?=[^\s*])([^*\n]*?[^\s*.,;:!?])([.,;:!?]+)\1/gu;
// A whole span stays, as do marks standing alone like a bullet or a sum; any other run of marks goes.
const MARKS = /(\*\*(?=[^\s*])[^*\n]*?[^\s*]\*\*|\*(?=[^\s*])[^*\n]*?[^\s*]\*|(?<!\S)\*+(?!\S))|\*+/gu;

/** The model's marks as the page reads them: asterisk pairs, stops outside, no code or underline marks. */
export const readEmphasis = (text: string) =>
  text.replace(/`|__/gu, "").replace(STOP_INSIDE, "$1$2$1$3").replace(MARKS, "$1");

export const withoutEmphasis = (text: string) => text.replace(EMPHASIS_SPAN, "$1$2");

/** Words in one style. */
export interface Run {
  text: string;
  mark: "bold" | "italic" | null;
}

/** A line's words in runs of one style each, the marks themselves gone. */
export function splitEmphasis(line: string): Run[] {
  const runs: Run[] = [];
  let end = 0;
  for (const span of line.matchAll(EMPHASIS_SPAN)) {
    runs.push({ text: line.slice(end, span.index), mark: null });
    runs.push(span[1] === undefined ? { text: span[2]!, mark: "italic" } : { text: span[1], mark: "bold" });
    end = span.index + span[0].length;
  }
  runs.push({ text: line.slice(end), mark: null });
  return runs.filter(run => run.text !== "");
}
