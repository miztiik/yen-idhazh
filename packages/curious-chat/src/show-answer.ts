/** What of a model's words does the reader see, while they arrive and once they are all in? */
import { readEmphasis, withoutEmphasis } from "./emphasis";
import { withoutAddresses } from "./find-address";
import { CITATION_MARK, markedNumbers, STORY_CREDIT } from "./find-citations";
import { LIST_ITEM } from "./lay-out-answer";
import { splitWords } from "./split-words";

// The page shows paragraphs, section headings, lists, bold and italics, so link targets are dropped.
const LINK = /\[(?!\s*(?:(?:story|stories)\s+)?\d)([^\]\n]*)\]\([^)\n]*\)/giu;
const HEADING = /^[ \t]*#{1,6}[ \t]+/gmu;
// A heading with nothing after it heads nothing, so it is not shown; while streaming it waits for its words.
const TRAILING_HEADING = /\n+### [^\n]*$/u;
const RULE = /^[^\S\n]*(?:[-*_][^\S\n]*){3,}$/gmu;
// The prompt names its fence "UNTRUSTED", and a small model then calls the stories that: "the UNTRUSTED source".
const FENCE_AS_SOURCE = /\b([Tt]h(?:e|is)) UNTRUSTED[A-Z_0-9]*\b(?!\s+markers?\b)(?: sources?\b)?(?: text\b)?/gu;
// A small model can copy our instructions back; a sentence naming the prompt's markers is one of them.
const ECHO = /[^.!?\n]*UNTRUSTED[^.!?\n]*[.!?]?/gu;
// A small model often opens by talking about answering, as in "Okay, here's my response:". An
// interjection alone goes, but the sentence it starts is the answer and stays.
const OPENER = /^\s*(?:(?:okay|ok|sure|certainly|alright|great|absolutely)[,!]\s*(?:(?:here(?:['\u2019]s| is| are)\b[^.:\n]*:|let['\u2019]s\b[^.:\n]*[.:])\s*)?|let['\u2019]s (?:proceed|begin|start|move on|dive in)\b[^.:\n]*[.:]\s*|here(?:['\u2019]s| is| are)\b[^.:\n]*\b(?:response|answer|summary|breakdown|list)\b[^.:\n]*:\s*|the (?:story|article) is:\s*)/iu;
const OPENING = /^\s*(?:(?:(?:okay|ok|sure|certainly|alright|great|absolutely)[,!]|let['\u2019]s\b|here(?:['\u2019]s| is| are)\b)[^.:\n]*|(?:based on|according to|the (?:provided |given )?(?:text|stories))\b[^.:,\n]*)$/iu;
// Words that point at the text the model was given, which the reader never sees: at the start of a
// line or a sentence, after any citations.
const FROM_GIVEN = /(^[^\S\n]*|(?<=[.!?][^\S\n]))((?:\[\d+\][^\S\n]*)*)(?:(?:based on|according to) (?:the (?:(?:provided|given) (?:text|stories|news|information|articles|sources)|(?:text|stories|news|information|articles|sources) (?:provided|given)|text|stories))[,:]\s*|the (?:provided |given )?(?:text|stories|story)(?: (?:also|explicitly|clearly|collectively|together|all|overall))? (?:states?|says?|reports?|indicates?|shows?|confirms?|suggests?) that\s+)(\p{L}?)/gimu;
// The same text as the subject of a sentence reads as the news coverage it is.
const GIVEN_SUBJECT = /\b(the|this) (?:(?:provided|given) )?text(?= (?:also |explicitly )?(?:states|says|reports|indicates|shows|confirms|suggests|notes|focuses|details|mentions|describes|discusses|highlights|covers|provides|explains|does not|doesn['\u2019]t)\b)/giu;
// "The provided stories" are just the stories to a reader, and "the provided text" the coverage.
const GIVEN_ADJECTIVE = /\b(the|these|this) (?:provided|given) (?:(text)\b|(?=(?:news )?(?:stories|articles|sources|information)\b))/giu;
// "Story [2] mentions that ..." names the prompt's numbering; the number cites the words instead.
const STORY_LEAD = /(^[^\S\n]*|(?<=[.!?][^\S\n]))(?:the )?story(?: number)? ?(\[\d+\]) (?:contains the answer\. ?|(?:also )?(?:states|says|reports|mentions|notes|indicates|shows|explains|confirms) that (\p{L}))/gimu;
// A closing offer of more help is chat habit, not part of the answer.
const OFFER = /(?<=[.!?\]][^\S\n]*|\n)(?:let me know\b|if you(?:['\u2019]d| would) like\b|would you like\b|do you want\b|feel free to ask\b)[^\n]*$/iu;
// A label such as "Main point:" or "Facts:", bold or not, is our instruction copied back as a heading.
const SHAPE_LABEL = /^[^\S\n]*(?:(?:[-*\u2022]|\d{1,2}[.)])[^\S\n]+)?\*{0,2}(?:(?:direct )?answer|main point|key points?|facts|reasons(?: given)?(?: in the stories)?|summary|conclusion|background|what (?:happened|others say|the stories (?:say|do not say)))\*{0,2}[^\S\n]*:\*{0,2}[^\S\n]*/gimu;
const LINE_MARK = /^([^\S\n]*(?:(?:[-*\u2022]|\d{1,2}[.)])[^\S\n]+)?)((?:\[\d+\])+)/u;
const SENTENCE_END = /[.!?]["'\u201d)*]*$/u;
// "due to tariffs, [1]." reads as "due to tariffs [1]."
const COMMA_BEFORE_MARK = /,[^\S\n]*(?=(?:\[\d+\])+[.!?])/gu;

const nameCoverage = (text: string) => text.replace(FENCE_AS_SOURCE,
  (_, word: string) => (word.startsWith("T") ? "The coverage" : "the coverage"));

/** A model's reasoning can name the prompt's markers, which mean nothing to a reader. */
export const showReasoning = (reasoning: string) =>
  nameCoverage(reasoning).replace(/(?:<<<)?(?:BEGIN_|END_)?UNTRUSTED_SOURCE_TEXT(?:>>>)?/gu, "stories");

/** A line that cites before each sentence cites after it instead, which is how the page reads citations. */
function citeAfter(line: string): string {
  const lead = LINE_MARK.exec(line);
  if (!lead) return line;
  const [prefix, marks] = [lead[1]!, lead[2]!];
  const rest = line.slice(lead[0].length).trim();
  // A line numbered at both ends cites once, at its end.
  if (rest.replace(/[.!?]+$/u, "").endsWith(marks)) return prefix + rest;
  const parts = line.slice(prefix.length).split(/((?:\[\d+\])+)/u).slice(1);
  const pairs = parts.flatMap((mark, at) => (at % 2 === 0 ? [[mark, parts[at + 1]!.trim()] as const] : []));
  if (!pairs.slice(0, -1).every(([, text]) => SENTENCE_END.test(text))) return line;
  return prefix + pairs.flatMap(([mark, text]) => (text ? [`${text} ${mark}`] : [])).join(" ");
}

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
  if (rest === text || (complete && !rest.trim())) return text;
  return rest.replace(/^\p{Ll}/u, first => first.toUpperCase());
}

/** A first line that only repeats the question, as a heading would, is not part of the answer. */
function withoutEcho(text: string, question: string, complete: boolean): string {
  const [first = "", ...rest] = text.trimStart().split("\n");
  const words = (line: string) => splitWords(line.replace(CITATION_MARK, " ")).map(word => word.text).join(" ");
  const [asked, said] = [words(question), words(first)];
  // While it streams, a line still spelling the question out is held back.
  if (rest.length === 0) return !complete && asked.startsWith(said) ? "" : text;
  return said === asked && !/[.!]\s*$/u.test(first) ? rest.join("\n") : text;
}

export interface ShowOptions {
  /** False while the answer is still being written. */
  complete?: boolean;
  /** The question, so a first line repeating it is dropped. */
  question?: string;
  /** How much bold is kept; unset keeps all of it. */
  bold?: BoldLimits;
}

export interface BoldLimits {
  /** The most bold phrases one answer keeps. */
  bold_spans: number;
  /** The most words one bold phrase or list label may hold. */
  bold_words: number;
}

/** More bold stresses nothing. A short line of nothing but bold, with words after it, is a section heading. */
function limitBold(text: string, { bold_spans, bold_words }: BoldLimits): string {
  let kept = 0;
  const lines = text.split("\n");
  return lines.map((line, at) => {
    const alone = line.replace(LIST_ITEM, "").replace(/\[\d+\]/gu, "").trim().replace(/[.!?:]+$/u, "").trim();
    const title = /^\*\*([^*\n]*[^*\n.!:])\*\*:?$/u.exec(line.trim())?.[1];
    if (title && title.split(/\s+/u).length <= bold_words && lines.slice(at + 1).some(next => next.trim())) {
      return `### ${title}`;
    }
    return line.replace(/\*\*([^*\n]+)\*\*/gu, (marked, words: string) => {
      if (marked === alone || kept >= bold_spans || words.split(/\s+/u).length > bold_words) return words;
      kept += 1;
      return marked;
    });
  }).join("\n");
}

/** A list item's short label, "Cash: banks ran out", reads as one in bold, whether or not the model marked it. */
const boldLabels = (text: string, words: number) => text.split("\n").map(line => line.replace(
  /^([^\S\n]*(?:[-*\u2022]|\d{1,2}[.)])[^\S\n]+)([^:*[\]\n]{2,60}):(?=\s)/u,
  (match, bullet: string, label: string) => (label.split(/\s+/u).length <= words ? `${bullet}**${label}**:` : match),
)).join("\n");

/** `stories` is how many the model read; a citation of any other is dropped. */
export function showAnswer(
  written: string, stories: number, { complete = true, question = "", bold }: ShowOptions = {},
): string {
  const arrived = nameCoverage(complete ? written : holdBack(written)).replace(ECHO, "").replace(RULE, "");
  const answer = readEmphasis(withoutOpener(arrived, complete).replace(LINK, "$1").replace(HEADING, "### "))
    .replace(/^### .*$/gmu, withoutEmphasis);
  const plain = (question ? withoutEcho(answer, question, complete) : answer).replace(STORY_CREDIT, "")
    .replace(SHAPE_LABEL, "").replace(/\n{3,}/gu, "\n\n");
  const shown = withoutAddresses(plain)
    .replace(CITATION_MARK, (_, list: string) =>
      markedNumbers(list).filter(number => number >= 1 && number <= stories).map(number => `[${number}]`).join(""))
    .replace(FROM_GIVEN, (_, lead: string, marks: string, first: string) => `${lead}${marks}${first.toUpperCase()}`)
    .replace(GIVEN_SUBJECT, (_, word: string) => (word.startsWith("T") ? "The coverage" : "the coverage"))
    .replace(GIVEN_ADJECTIVE, (_, word: string, text?: string) => `${word} ${text ? "coverage" : ""}`)
    .replace(STORY_LEAD, (_, lead: string, mark: string, first?: string) => `${lead}${mark} ${first?.toUpperCase() ?? ""}`)
    .split("\n").map(citeAfter).join("\n")
    .replace(COMMA_BEFORE_MARK, " ")
    .replace(OFFER, "")
    .replace(/[^\S\n]{2,}/gu, " ")
    .replace(/ ([.,;:!?])/gu, "$1")
    .trim()
    .replace(TRAILING_HEADING, "");
  return bold ? boldLabels(limitBold(shown, bold), bold.bold_words) : shown;
}
