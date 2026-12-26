/** Which sentences of an answer does a story in its prompt support, and which story should each cite? */
import nlp from "compromise/one";
import type { StoryRef } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { ExportedTurn } from "./declare-chat-export";

export type SentenceFlag = ExportedTurn["flags"][number];
/** A text's unit vector, from the encoder the committed search vectors came from. */
export type Embed = (text: string) => Promise<readonly number[]>;

export interface AnswerSentence {
  /** Without citation marks, list bullets and emphasis marks. */
  text: string;
  /** The story numbers written on it, each once. */
  wrote: number[];
}

export interface CheckedSentence extends AnswerSentence {
  /**
   * The stories it cites: the written numbers that name a story in the prompt, after a wrong one
   * is moved, or the story the page assigned when the model cited none.
   */
  cites: number[];
  /** True when the page chose the citation because the model cited no story of the prompt. */
  assigned: boolean;
  /** False for a refusal or a lead-in, which state nothing a story has to support. */
  claim: boolean;
  /** Similarity to the closest story it cites; null when it cites none with a vector. */
  similarity: number | null;
  flags: SentenceFlag[];
}

export interface CheckedAnswer {
  sentences: CheckedSentence[];
  /** The answer says the stories do not cover the question, and claims nothing else. */
  refused: boolean;
  flags: SentenceFlag[];
  /** Cited stories, in the order first cited. */
  cited: StoryRef[];
}

export interface CitableStory extends StoryRef {
  /** What the model read of it. */
  text: string;
  /** Its committed search vector; null when the month index holds none. */
  vector: readonly number[] | null;
}

const NUMBER_LIST = String.raw`\d{1,3}(?:\s*(?:,|;|&|and)\s*\d{1,3})*`;
const MARK = new RegExp(String.raw`\[\s*(?:(?:story|stories)\s+)?(${NUMBER_LIST})\s*\]`, "giu");
// A mark written after the full stop belongs to the sentence before it.
const MARKS_AFTER_STOP = new RegExp(
  String.raw`([.!?]["'\u201d\u2019)]*)[ \t]*((?:\[\s*(?:(?:story|stories)\s+)?${NUMBER_LIST}\s*\][ \t]*)+)`, "giu");

export function splitAnswer(answer: string): AnswerSentence[] {
  const joined = answer.replace(MARKS_AFTER_STOP, (_, stop: string, marks: string) => ` ${marks.trim()}${stop} `);
  const sentences: AnswerSentence[] = [];
  const parts = nlp(joined).json() as { text: string }[];
  for (const part of parts) {
    const wrote = [...part.text.matchAll(MARK)].flatMap(mark => mark[1]!.match(/\d+/gu)!.map(Number));
    const text = part.text
      .replace(MARK, " ")
      .replace(/^\s*(?:[-*\u2022#]+|\d{1,2}[.)])\s+/u, "")
      .replace(/\*\*|__|`/gu, "")
      .replace(/\s+/gu, " ")
      .replace(/ ([.,;:!?])/gu, "$1")
      .trim();
    if (/[\p{L}\p{N}]/u.test(text)) sentences.push({ text, wrote: [...new Set(wrote)] });
    else if (sentences.length > 0) sentences.at(-1)!.wrote = [...new Set([...sentences.at(-1)!.wrote, ...wrote])];
  }
  return sentences;
}

// The ways English says the stories hold no answer, as a closed list; "but" or "however" adds a claim.
const REFUSALS = [
  /\b(?:digest|stories|story|articles?|sources?|text|information|summaries)\b[^.]{0,80}?\b(?:do|does|did)(?:\s+not|n['\u2019]t)\s+(?:\w+ly\s+)?(?:cover|mention|say|include|contain|answer|address|provide|discuss|report|state|specify|give|talk|tell|offer|have)\b/iu,
  /\b(?:none|neither) of the (?:\w+ )?(?:stories|articles|sources)\b/iu,
  /\b(?:there is|there['\u2019]s) (?:no|not any) (?:information|mention|story|news|coverage)\b/iu,
  /\b(?:is|are|was|were) not (?:covered|mentioned|discussed|included|reported|addressed)\b[^.]{0,60}\b(?:digest|stories|story|articles?|sources?|text)\b/iu,
  /\bnot (?:covered )?in the (?:digest|stories)\b/iu,
];
const CONTRAST = /\b(?:but|however|although|though|except)\b/iu;

export function isRefusal(sentence: string): boolean {
  return REFUSALS.some(pattern => pattern.test(sentence)) && !CONTRAST.test(sentence);
}

// English number words are the grammar of a number, so a story's "three" supports an answer's "3".
const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SPELLED = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${UNITS.slice(1, 10).join("|")}))?|(${UNITS.join("|")})|(dozen))\\b`, "giu");

const figuresIn = (text: string) =>
  (text.match(/\d+(?:,\d{3})*(?:\.\d+)?/gu) ?? []).map(figure => Number(figure.replaceAll(",", "")));

function figuresOfStory(text: string): Set<number> {
  const spelled = [...text.matchAll(SPELLED)].map(([, tens, unit, small, dozen]) => {
    if (tens) return 20 + 10 * TENS.indexOf(tens.toLowerCase()) + (unit ? UNITS.indexOf(unit.toLowerCase()) : 0);
    return dozen ? 12 : UNITS.indexOf(small!.toLowerCase());
  });
  return new Set([...figuresIn(text), ...spelled]);
}

const dot = (left: readonly number[], right: readonly number[]) =>
  left.reduce((sum, value, index) => sum + value * right[index]!, 0);

/**
 * A claim the model left uncited is assigned the closest story that reaches `support_floor`,
 * preferring one that holds its figures. Another story given that is `citation_move_margin` closer
 * than a written citation, and holds the sentence's figures, takes the citation. A claim is flagged
 * when the model cited no story of the prompt, when one of its figures is in no story it cites, or
 * when it is less similar than `support_floor` to every one of them.
 */
export async function checkAnswer(
  answer: string,
  stories: readonly CitableStory[],
  embed: Embed,
  settings: Pick<BrowserChatSettings, "support_floor" | "citation_move_margin">,
): Promise<CheckedAnswer> {
  const figures = stories.map(story => figuresOfStory(story.text));
  const sentences: CheckedSentence[] = [];
  for (const sentence of splitAnswer(answer)) {
    const claim = !isRefusal(sentence.text) && !sentence.text.endsWith(":");
    if (!claim) {
      sentences.push({ ...sentence, cites: [], assigned: false, claim, similarity: null, flags: [] });
      continue;
    }
    const vector = await embed(sentence.text);
    const scores = stories.map(story => (story.vector ? dot(vector, story.vector) : null));
    const closestOf = (numbers: readonly number[]) => {
      const scored = numbers.map(number => scores[number - 1]).filter(score => typeof score === "number");
      return scored.length > 0 ? Math.max(...scored) : null;
    };
    // Closest first; a story with no vector cannot be compared, so it is never chosen.
    const ranked = stories.map((_, index) => index + 1)
      .filter(number => scores[number - 1] !== null)
      .sort((a, b) => scores[b - 1]! - scores[a - 1]!);
    const stated = figuresIn(sentence.text);
    const holds = (numbers: readonly number[]) => stated.every(figure => numbers.some(n => figures[n - 1]!.has(figure)));

    let cites = sentence.wrote.filter(number => number >= 1 && number <= stories.length);
    const written = cites.length > 0;
    if (!written) {
      const near = ranked.filter(number => scores[number - 1]! >= settings.support_floor);
      cites = near.length > 0 ? [near.find(number => holds([number])) ?? near[0]!] : [];
    } else {
      const cited = closestOf(cites);
      const better = ranked.find(number => !cites.includes(number) && holds([number]));
      const score = better === undefined ? null : scores[better - 1]!;
      if (cited !== null && score !== null && score >= settings.support_floor
        && score - cited >= settings.citation_move_margin) {
        cites = [better!];
      }
    }

    const similarity = closestOf(cites);
    const flags: SentenceFlag[] = [];
    if (!written) flags.push("uncited_sentence");
    if (cites.length > 0 && !holds(cites)) flags.push("unsupported_number");
    if (similarity !== null && similarity < settings.support_floor) flags.push("unsupported_sentence");
    sentences.push({ ...sentence, cites, assigned: !written && cites.length > 0, claim, similarity, flags });
  }
  const cited = [...new Set(sentences.flatMap(sentence => sentence.cites))]
    .map(number => ({ date: stories[number - 1]!.date, item_id: stories[number - 1]!.item_id }));
  return {
    sentences,
    refused: !sentences.some(sentence => sentence.claim) && sentences.some(sentence => isRefusal(sentence.text)),
    flags: [...new Set(sentences.flatMap(sentence => sentence.flags))],
    cited,
  };
}

/** The claims that passed every check, which is what a follow-up question may carry of an answer. */
export function supportedSentences(checked: CheckedAnswer): string[] {
  return checked.sentences.filter(sentence => sentence.claim && sentence.flags.length === 0)
    .map(sentence => sentence.text);
}
