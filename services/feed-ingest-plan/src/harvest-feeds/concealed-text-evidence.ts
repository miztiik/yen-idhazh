/** How many marks of hidden text do a page's title and body hold, as the cleaner is about to read them? */
import { ArticleConcealedTextEvidenceSchema, ConcealedTextCountsSchema } from "@idhazh/common-contracts";
import type { ArticleConcealedTextEvidence, ConcealedTextCounts } from "@idhazh/common-contracts";
import { holdsVisibleText, keepInvisibleCharacters, measureConcealedText } from "@idhazh/common-contracts/source-text";
import { decodeHtmlText } from "./decode-html-text";

// The HTML elements that start a new line of text. These are the HTML specification's names and cannot vary.
const LINE_STARTING = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "BR", "CAPTION", "DD", "DETAILS", "DIALOG", "DIV", "DL", "DT",
  "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HGROUP", "HR",
  "LI", "MAIN", "MENU", "NAV", "OL", "OPTION", "P", "PRE", "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH",
  "THEAD", "TR", "UL",
]);
// Code and styling, which the extractor removes before it reads the page.
const NOT_PROSE = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED"]);
const MATHEMATICS = "MATH";

const COUNT_NAMES = ConcealedTextCountsSchema.keyof().options;

const add = (total: number, next: number) => total + next;

function combine(counts: readonly ConcealedTextCounts[], join: (total: number, next: number) => number): ConcealedTextCounts {
  return ConcealedTextCountsSchema.parse(Object.fromEntries(
    COUNT_NAMES.map(name => [name, counts.reduce((total, one) => join(total, one[name]), 0)]),
  ));
}

function sumConcealedText(counts: readonly ConcealedTextCounts[]): ConcealedTextCounts {
  return combine(counts, add);
}

// Elements a reader is not shown. The extractor removes most of them and joins the text on either side, but it keeps a
// hidden preformatted block and hidden code, so all of them are read apart rather than skipped: their text is measured,
// and it does not separate the text around it.
const hiddenFromReaders = (element: Element) => element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true";
const KEPT_WHEN_HIDDEN = new Set(["PRE", "CODE"]);

type Frame = { next: Node | null; block: boolean; visible: boolean; everyElementIsABlock: boolean; start: number };
type Subtree = { root: Node; everyElementIsABlock: boolean };

// The text of one subtree as runs: stretches of text a reader meets without a line break between them. The extractor
// joins text across an element that holds nothing a reader can see, so such a block neither ends a run nor keeps anything
// but its invisible characters, and a block that holds visible text ends a run on both sides. Inside mathematics and
// inside hidden elements the extractor removes, every element is read as a block, because rendered mathematics writes
// invisible characters between neighbouring elements and hides a copy of itself from readers.
function readRuns(subtree: Subtree, isDeferred: (element: Element) => boolean, deferred: Subtree[]): string[] {
  const tokens: (string | Frame)[] = [];
  // Children are followed by sibling links: indexing a live child list rebuilds it on every access.
  const stack: Frame[] = [{
    next: subtree.root.firstChild, block: false, visible: false, everyElementIsABlock: subtree.everyElementIsABlock, start: -1,
  }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const child = frame.next;
    if (child === null) {
      stack.pop();
      if (frame.block) tokens.push(frame);
      if (frame.visible && stack.length > 0) stack[stack.length - 1]!.visible = true;
      continue;
    }
    frame.next = child.nextSibling;
    if (child.nodeType === child.TEXT_NODE) {
      const text = child.textContent ?? "";
      tokens.push(text);
      if (holdsVisibleText(text)) frame.visible = true;
    } else if (child.nodeType === child.ELEMENT_NODE) {
      const element = child as Element;
      const name = element.tagName;
      if (NOT_PROSE.has(name)) continue;
      if (hiddenFromReaders(element) || isDeferred(element)) {
        const hiddenAndRemoved = hiddenFromReaders(element) && !KEPT_WHEN_HIDDEN.has(name);
        deferred.push({ root: element, everyElementIsABlock: frame.everyElementIsABlock || hiddenAndRemoved });
        continue;
      }
      const everyElementIsABlock = frame.everyElementIsABlock || name === MATHEMATICS;
      const block = everyElementIsABlock || LINE_STARTING.has(name);
      const opened: Frame = {
        next: element.firstChild, block, visible: name === "BR" || name === "HR", everyElementIsABlock, start: tokens.length,
      };
      if (block) tokens.push(opened);
      stack.push(opened);
    }
  }
  const runs: string[] = [];
  let current = "";
  let withoutVisibleText = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (typeof token === "string") current += withoutVisibleText > 0 ? keepInvisibleCharacters(token) : token;
    else if (token.visible) {
      if (current !== "") runs.push(current);
      current = "";
    } else withoutVisibleText += index === token.start ? 1 : -1;
  }
  if (current !== "") runs.push(current);
  return runs;
}

// The text nodes of the page as the parser decoded them, before anything is cleaned. Elements the planner removes as
// not being the article are read apart: their own text is measured, but they do not separate the text around them.
export function measurePageConcealedText(document: Document, removable: ReadonlySet<Element>): ConcealedTextCounts {
  const deferred: Subtree[] = [{ root: document.body ?? document.documentElement, everyElementIsABlock: false }];
  const isDeferred = (element: Element) => removable.has(element);
  const runs: string[] = [];
  for (let index = 0; index < deferred.length; index += 1) {
    for (const run of readRuns(deferred[index]!, isDeferred, deferred)) runs.push(run);
  }
  return sumConcealedText(runs.map(measureConcealedText));
}

// A title is read as HTML before it is cleaned, so a mark written as a character reference exists only after that
// read. The marks present as written and the marks the read reveals are different marks, so they add.
export function measureTitleConcealedText(raw: string): ConcealedTextCounts {
  return sumConcealedText([measureConcealedText(raw), measureConcealedText(decodeHtmlText(raw))]);
}

// The body is the page's text nodes plus what the extractor takes from attributes such as an image's alt text, which
// is in its Markdown and not in a text node, so the two add. The extractor can choose a title that no single source
// names, so every candidate string is measured and the largest count of each kind is kept: they are alternatives for
// one field, not parts of it.
export function assembleArticleConcealedText(
  parts: { page: ConcealedTextCounts; markdown: string; titles: readonly string[] },
): ArticleConcealedTextEvidence {
  return ArticleConcealedTextEvidenceSchema.parse({
    title: combine(parts.titles.map(measureTitleConcealedText), Math.max),
    body: sumConcealedText([parts.page, measureConcealedText(parts.markdown)]),
  });
}

export function measureNoConcealedText(): ArticleConcealedTextEvidence {
  return { title: measureConcealedText(""), body: measureConcealedText("") };
}
