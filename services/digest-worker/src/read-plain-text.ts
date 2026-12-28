/** What prose does an article's Markdown hold, without its markup and page furniture? */
import { BLOB_PLACEHOLDER, LINK_PLACEHOLDER } from "@idhazh/common-contracts/source-text";
import type { StoryFactsSettings } from "./read-story-facts-settings";

// Control characters the cleaner removes from every source text, so they can mark rendered parts.
const BLOCK = "\u0000";
const LINK_OPEN = "\u0001";
const LINK_CLOSE = "\u0002";
const IMAGE = "\u0003";
const IMAGES = /\u0003([^\u0003]*)\u0003/gu;
const LINKS = /\u0001[^\u0002]*\u0002/gu;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The planner's address pattern takes a link's closing bracket with the URL it replaces.
const UNCLOSED_LINK = new RegExp(`\\]\\(${escaped(LINK_PLACEHOLDER)}(?!\\)|[ \\t]+")`, "gu");
const PLACEHOLDERS = new RegExp(`<?(?:${escaped(LINK_PLACEHOLDER)}|${escaped(BLOB_PLACEHOLDER)})>?`, "gu");
const INLINE_TAG = /<\/?[A-Za-z][^<>]*>/gu;
// Latin and CJK sentence punctuation, with any closing quote or bracket after it.
const SENTENCE_END = /[.!?\u2026\u3002\uff01\uff1f]["'\u201d\u2019)\]]*$/u;

/** A link card: "[" on its own line, the card's blocks, then "](url)", which Markdown cannot parse as a link. */
const linkCard = (lines: number) => new RegExp(
  "^[ \\t]*(?:(?:[-*+]|\\d+[.)])[ \\t]+)?\\[[ \\t]*\\n"
  + `(?:(?![ \\t]*\\]\\()(?![^\\n]*\\[[ \\t]*$)[^\\n]*\\n){0,${lines}}?`
  + "[ \\t]*\\]\\([^\\n]*$",
  "gmu",
);

const clean = (text: string) => text.replace(PLACEHOLDERS, " ").replace(INLINE_TAG, " ")
  .replace(/\*+|_{2,}|\|/gu, " ").replace(/\s+/gu, " ").trim();
const worded = (text: string) => /[\p{L}\p{N}]/u.test(text);
const wordCount = (text: string) => text.split(" ").length;
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** A caption says its image's description again and adds little beyond it. */
function repeats(prose: string, description: string, rules: StoryFactsSettings["plain_text"]): boolean {
  const [shorter, longer] = [letters(prose), letters(description)].sort((left, right) => left.length - right.length);
  return shorter!.length >= rules.caption_match_chars && longer!.length <= rules.caption_max_stretch * shorter!.length
    && longer!.includes(shorter!.slice(0, 2 * rules.caption_match_chars));
}

function renderBlocks(markdown: string): string[] {
  const block = (children: string) => `${children}${BLOCK}`;
  const cell = (children: string) => `${children} `;
  return Bun.markdown.render(markdown, {
    heading: block, paragraph: block, listItem: block, tr: block, th: cell, td: cell,
    list: children => `${BLOCK}${children}`, hr: () => BLOCK, code: () => "", html: () => "",
    link: children => `${LINK_OPEN}${children}${LINK_CLOSE}`,
    image: children => `${IMAGE}${children}${IMAGE}`,
  }, { autolinks: false }).split(BLOCK);
}

/**
 * One block a line, blank lines between, with link labels kept. Images, captions, link cards, blocks that are only
 * links and short unpunctuated furniture are left out, so their names and dates never reach a story's facts.
 */
export function readPlainText(markdown: string, rules: StoryFactsSettings["plain_text"]): string {
  const repaired = markdown.replace(linkCard(rules.card_lines), "").replace(UNCLOSED_LINK, `](${LINK_PLACEHOLDER})`);
  const kept: string[] = [];
  let pictured: string[] | undefined;
  for (const block of renderBlocks(repaired)) {
    const described = [...block.matchAll(IMAGES)].map(match => match[1]!);
    const body = block.replace(IMAGES, " ");
    const prose = clean(body.replaceAll(LINK_OPEN, "").replaceAll(LINK_CLOSE, ""));
    const outsideLinks = clean(body.replace(LINKS, " "));
    if (!worded(outsideLinks)) {
      if (described.length > 0) pictured = described;
      continue;
    }
    const caption = described.length > 0 ? described : pictured;
    pictured = undefined;
    // A caption repeats its image's description, or ends in a credit rather than as a sentence or a lead to one.
    if (caption !== undefined && ((!SENTENCE_END.test(prose) && !prose.endsWith(":"))
      || caption.some(description => repeats(prose, description, rules)))) continue;
    const furniture = wordCount(prose) <= rules.furniture_words && !SENTENCE_END.test(prose);
    const leadIn = block.includes(LINK_OPEN) && outsideLinks.endsWith(":")
      && wordCount(outsideLinks) <= rules.furniture_words;
    if (!furniture && !leadIn) kept.push(prose);
  }
  return kept.join("\n\n");
}
