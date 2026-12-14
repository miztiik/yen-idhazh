/** Measure the text a page hands the cleaner for the marks of hidden text, before the cleaner deletes them. */
import { ArticleConcealedTextEvidenceSchema, ConcealedTextCountsSchema } from "@idhazh/common-contracts";
import type { ArticleConcealedTextEvidence, ConcealedTextCounts } from "@idhazh/common-contracts";
import { measureConcealedText } from "@idhazh/common-contracts/source-text";
import { decodeHtmlText } from "./decode-html-text";

// The HTML elements that start a new line of text. Text on either side of one is not the same word, so a run of
// text ends there. These are the HTML specification's names and cannot vary.
const LINE_STARTING = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "BR", "CAPTION", "DD", "DETAILS", "DIALOG", "DIV", "DL", "DT",
  "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HGROUP", "HR",
  "LI", "MAIN", "MENU", "NAV", "OL", "OPTION", "P", "PRE", "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH",
  "THEAD", "TR", "UL",
]);
// Elements whose text is code or styling, which the extractor removes before it reads the page.
const NOT_PROSE = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED"]);
// Mathematics writes invisible operators between the letters of neighbouring elements, so every element inside it
// ends a run: a mark inside one run of text is counted, and a mark between two elements is not.
const MATHEMATICS = "MATH";

const COUNT_NAMES = ConcealedTextCountsSchema.keyof().options;

const add = (total: number, next: number) => total + next;

function combine(counts: readonly ConcealedTextCounts[], join: (total: number, next: number) => number): ConcealedTextCounts {
  return ConcealedTextCountsSchema.parse(Object.fromEntries(
    COUNT_NAMES.map(name => [name, counts.reduce((total, one) => join(total, one[name]), 0)]),
  ));
}

function textRuns(root: Node): string[] {
  const runs: string[] = [];
  let current = "";
  const end = () => {
    if (current !== "") runs.push(current);
    current = "";
  };
  // Children are followed by sibling links: indexing a live child list rebuilds it on every access.
  const stack: { next: Node | null; startsLine: boolean; inMathematics: boolean }[] = [
    { next: root.firstChild, startsLine: true, inMathematics: false },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const child = frame.next;
    if (child === null) {
      if (frame.startsLine) end();
      stack.pop();
      continue;
    }
    frame.next = child.nextSibling;
    if (child.nodeType === child.TEXT_NODE) {
      current += child.textContent ?? "";
    } else if (child.nodeType === child.ELEMENT_NODE) {
      const name = (child as Element).tagName;
      if (NOT_PROSE.has(name)) continue;
      const inMathematics = frame.inMathematics || name === MATHEMATICS;
      const startsLine = inMathematics || LINE_STARTING.has(name);
      if (startsLine) end();
      stack.push({ next: child.firstChild, startsLine, inMathematics });
    }
  }
  return runs;
}

// The text nodes of the page as the parser decoded them, before anything is cleaned.
export function measurePageConcealedText(document: Document): ConcealedTextCounts {
  return combine(textRuns(document.body ?? document.documentElement).map(measureConcealedText), add);
}

// A title is read as HTML before it is cleaned, so a mark written as a character reference exists only after that
// read. The marks present as written and the marks the read reveals are different marks, so they add.
export function measureTitleConcealedText(raw: string): ConcealedTextCounts {
  return combine([measureConcealedText(raw), measureConcealedText(decodeHtmlText(raw))], add);
}

// The body is the page's text nodes plus what the extractor takes from attributes such as an image's alt text, which
// is in its Markdown and not in a text node, so the two add. The title is one of several candidate strings for the
// same field, so the largest counts.
export function assembleArticleConcealedText(
  parts: { page: ConcealedTextCounts; markdown: string; titles: readonly string[] },
): ArticleConcealedTextEvidence {
  return ArticleConcealedTextEvidenceSchema.parse({
    title: combine(parts.titles.map(measureTitleConcealedText), Math.max),
    body: combine([parts.page, measureConcealedText(parts.markdown)], add),
  });
}

export function measureNoConcealedText(): ArticleConcealedTextEvidence {
  return { title: measureConcealedText(""), body: measureConcealedText("") };
}
