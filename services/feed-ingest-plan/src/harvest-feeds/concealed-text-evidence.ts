/** Measure the raw text of one page for the marks of hidden text before the cleaner deletes them. */
import { ArticleConcealedTextEvidenceSchema, ConcealedTextCountsSchema } from "@idhazh/common-contracts";
import type { ArticleConcealedTextEvidence, ConcealedTextCounts } from "@idhazh/common-contracts";
import { measureConcealedText } from "@idhazh/common-contracts/source-text";

// The HTML elements that start a new line of text. Text on either side of one is not the same word, so a run of
// text ends there. These are the HTML specification's names and cannot vary.
const LINE_STARTING = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "BR", "CAPTION", "DD", "DETAILS", "DIALOG", "DIV", "DL", "DT",
  "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HGROUP", "HR",
  "LI", "MAIN", "MENU", "NAV", "OL", "OPTION", "P", "PRE", "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH",
  "THEAD", "TR", "UL",
]);
// Elements whose text is not prose: code and styling, which the extractor removes, and mathematics, which writes
// invisible operators between letters.
const NOT_PROSE = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "MATH"]);

function textRuns(root: Node): string[] {
  const runs: string[] = [];
  let current = "";
  const end = () => {
    if (current !== "") runs.push(current);
    current = "";
  };
  // Children are followed by sibling links: indexing a live child list rebuilds it on every access.
  const stack: { next: Node | null; startsLine: boolean }[] = [{ next: root.firstChild, startsLine: true }];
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
      const startsLine = LINE_STARTING.has(name);
      if (startsLine) end();
      stack.push({ next: child.firstChild, startsLine });
    }
  }
  return runs;
}

function sum(counts: readonly ConcealedTextCounts[]): ConcealedTextCounts {
  return ConcealedTextCountsSchema.parse({
    invisible_in_word_chars: counts.reduce((total, one) => total + one.invisible_in_word_chars, 0),
    tag_chars_outside_flags: counts.reduce((total, one) => total + one.tag_chars_outside_flags, 0),
    bidi_override_chars: counts.reduce((total, one) => total + one.bidi_override_chars, 0),
    readable_base64_runs: counts.reduce((total, one) => total + one.readable_base64_runs, 0),
  });
}

export function measureArticleConcealedText(document: Document, rawTitle: string): ArticleConcealedTextEvidence {
  return ArticleConcealedTextEvidenceSchema.parse({
    title: measureConcealedText(rawTitle),
    body: sum(textRuns(document.body ?? document.documentElement).map(measureConcealedText)),
  });
}

export function measureNoConcealedText(): ArticleConcealedTextEvidence {
  return { title: measureConcealedText(""), body: measureConcealedText("") };
}
