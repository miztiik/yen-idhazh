/** Which sentences of an answer do its stories support or contradict? */
import type { StoryRef } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { CheckedSentence, SENTENCE_FLAGS } from "./declare-turn-trace";
import { readEmphasis, withoutEmphasis } from "./emphasis";
import { CITATION_MARK, markedNumbers, STORY_CREDIT } from "./find-citations";
import { HEADING_LINE } from "./lay-out-answer";
import type { Entailment, Judges } from "./load-helper-models";
import { shareWords } from "./share-words";
import { splitPassages } from "./split-passages";
import { splitSentences } from "./split-sentences";
import { contentStems } from "./split-words";

export type { CheckedSentence };
export type SentenceFlag = (typeof SENTENCE_FLAGS)[number];
/** A text's unit vector, from the encoder the committed search vectors came from. */
export type Embed = (text: string) => Promise<readonly number[]>;

export interface AnswerSentence {
  /** Without citation marks, list bullets and emphasis marks. */
  text: string;
  /** The story numbers written on it, each once. */
  wrote: number[];
}

export interface CheckedAnswer {
  sentences: CheckedSentence[];
  /** The answer says the stories do not cover the question, and claims nothing else. */
  refused: boolean;
  flags: SentenceFlag[];
}

export interface CitableStory extends StoryRef {
  title: string;
  /** What the story says, as the verifier reads it: title, source, day and summary. */
  text: string;
}

/** A mark written after the full stop belongs to the sentence before it. */
export const MARKS_AFTER_STOP = new RegExp(
  String.raw`([.!?]["'\u201d\u2019)]*)[ \t]*((?:${CITATION_MARK.source}[ \t]*)+)`, "giu");
// A line break tag or an echoed fence marker states nothing.
const MARKUP = /<\/?[a-z]+\s*\/?>|<<<[A-Z_]+>>>/giu;

export function splitAnswer(answer: string): AnswerSentence[] {
  const body = answer.split("\n").filter(line => !HEADING_LINE.test(line)).join("\n");
  const joined = readEmphasis(body.replace(MARKUP, " "))
    .replace(MARKS_AFTER_STOP, (_, stop: string, marks: string) => ` ${marks.trim()}${stop} `);
  const sentences: AnswerSentence[] = [];
  for (const part of splitSentences(joined)) {
    const wrote = [...part.matchAll(CITATION_MARK)].flatMap(mark => markedNumbers(mark[1]!));
    const text = withoutEmphasis(part
      .replace(CITATION_MARK, " ")
      .replace(/^\s*(?:[-*\u2022#]+|\d{1,2}[.)])\s+/u, ""))
      .replace(STORY_CREDIT, "")
      .replace(/\s+/gu, " ")
      .replace(/ ([.,;:!?])/gu, "$1")
      // What a removed mark leaves hanging: "as indicated in." and ",.".
      .replace(/,?\s+as (?:indicated|stated|reported|shown|noted|mentioned|evidenced|described) (?:in|by)(?=[.!?]*$)/iu, "")
      .replace(/,(?=[.!?]+$)/u, "")
      .trim();
    if (/[\p{L}\p{N}]/u.test(text)) sentences.push({ text, wrote: [...new Set(wrote)] });
    else if (sentences.length > 0) sentences.at(-1)!.wrote = [...new Set([...sentences.at(-1)!.wrote, ...wrote])];
  }
  return sentences;
}

// The ways English says the stories hold no answer, as a closed list.
const REFUSALS = [
  /\b(?:digest|stories|story|articles?|sources?|evidence|text|coverage|information|summaries)\b[^.]{0,80}?\b(?:do|does|did)(?:\s+not|n['\u2019]t)\s+(?:\w+ly\s+)?(?:cover|mention|say|include|contain|answer|address|provide|discuss|report|state|specify|give|talk|tell|offer|have)\b/iu,
  /\b(?:none|neither) of (?:the|these) (?:\w+ )?(?:stories|articles|sources)\b/iu,
  /\b(?:there is|there['\u2019]s) (?:no|not any) (?:information|evidence|mention|story|news|coverage)\b/iu,
  /\b(?:is|are|was|were) not (?:covered|mentioned|discussed|included|reported|addressed)\b[^.]{0,60}\b(?:digest|stories|story|articles?|sources?|evidence|text|coverage)\b/iu,
  /\bnot (?:covered )?in the (?:digest|stories|evidence)\b/iu,
  /^I (?:do not|don['\u2019]t|cannot|can['\u2019]t) (?:know|tell|say|confirm|determine|answer)\b/iu,
];
// "But" or "however" adds a claim after the refusal.
const CONTRAST = /\b(?:but|however|although|though|except)\b/iu;

const saysNoAnswer = (sentence: string) => REFUSALS.some(pattern => pattern.test(sentence));

/** A sentence that only says the stories hold no answer. */
export const isRefusal = (sentence: string) => saysNoAnswer(sentence) && !CONTRAST.test(sentence);

/** Whether the answer opens by saying the stories do not cover the question, whatever follows. */
export const saysNotCovered = (answer: string) =>
  splitAnswer(answer).slice(0, 2).some(sentence => saysNoAnswer(sentence.text));

/** Whether the whole answer only says the stories hold no answer, so nothing is left to follow up. */
export const saysOnlyNotCovered = (answer: string) =>
  splitAnswer(answer).every(sentence => isRefusal(sentence.text));

// English number words are the grammar of a number, so a story's "three" supports an answer's "3".
const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SPELLED = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${UNITS.slice(1, 10).join("|")}))?|(${UNITS.join("|")})|(dozen))\\b`, "giu");

const NUMBER = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
// Money is a figure with a currency written before it, "$96.65", or after it, "400 crore rupees".
const MONEY = new RegExp(
  String.raw`(?<mark>\$|\u20b9|\u20ac|\u00a3|\b(?:USD|INR|Rs\.?|EUR|GBP))\s?(?<after>${NUMBER})`
  + String.raw`|(?<before>${NUMBER})(?:[\s-]*(?:thousand|lakh|million|crore|billion|trillion|bn))*[\s-]*`
  + String.raw`(?<word>dollar|rupee|euro|pound)s?\b`, "giu");
const CURRENCIES: Record<string, string> = {
  "$": "usd", usd: "usd", dollar: "usd", "\u20b9": "inr", rs: "inr", "rs.": "inr", inr: "inr", rupee: "inr",
  "\u20ac": "eur", eur: "eur", euro: "eur", "\u00a3": "gbp", gbp: "gbp", pound: "gbp",
};
const toNumber = (figure: string) => Number(figure.replaceAll(",", ""));

/** Each number a text states, and each written as money, so an exchange rate is not dollars sold. */
function figuresIn(text: string): (number | string)[] {
  const numbers = (text.match(new RegExp(NUMBER, "gu")) ?? []).map(toNumber);
  const money = [...text.matchAll(MONEY)].map(({ groups }) =>
    `${CURRENCIES[(groups!.mark ?? groups!.word)!.toLowerCase()]} ${toNumber((groups!.after ?? groups!.before)!)}`);
  return [...numbers, ...money];
}

function figuresOfStory(text: string): Set<number | string> {
  const spelled = [...text.matchAll(SPELLED)].map(([, tens, unit, small, dozen]) => {
    if (tens) return 20 + 10 * TENS.indexOf(tens.toLowerCase()) + (unit ? UNITS.indexOf(unit.toLowerCase()) : 0);
    return dozen ? 12 : UNITS.indexOf(small!.toLowerCase());
  });
  return new Set([...figuresIn(text), ...spelled]);
}

// "Yes" or "No" before a stop or comma answers the question; "the evidence states that", "based on the
// news reports," and "the answer is" point at the prompt. What follows is the fact that is checked.
// "No new tolls" keeps its "No". A label such as "What led up to it:" is the answer's shape.
const LABEL = /^[\p{L}\p{N}][^.:!?"]{0,40}:\s+(?=\p{Lu})/u;
const LEAD = /^(?:yes|no)(?:\s*[,.:;!\u2014]\s*|\s+-\s+|$)/iu;
const POINTED = String.raw`(?:the )?(?:news )?(?:evidence|stories|story|sources?|reports?)`;
const ATTRIBUTION = new RegExp(
  String.raw`^(?:(?:according to|based on) ${POINTED}\s*,\s*`
  + String.raw`|${POINTED} (?:states?|suggests?|says?|shows?|indicates?|reports?|confirms?)(?: that)?\s+`
  + String.raw`|the answer(?: to (?:your|the) question)? is that\s+)`, "iu");
// Talk about the answering itself, such as "Okay, here is my response:", states nothing about the news.
const PREAMBLE = /^(?:okay|ok|sure|certainly|alright|great)\b[^.]*\b(?:question|response|answer|instructions|guidelines|text)\b/iu;

/**
 * A written sentence without its leading words about the question. A question, a lead-in, "Yes" or "No"
 * alone, or a lone word left by a cut answer claims nothing.
 */
function readSentence({ text, wrote }: AnswerSentence): AnswerSentence & { claim: boolean } {
  const stripped = text.replace(LABEL, "").replace(LEAD, "").replace(ATTRIBUTION, "");
  if (stripped === "") return { text, wrote, claim: false };
  const fact = stripped.replace(/^\p{Ll}/u, letter => letter.toUpperCase());
  const claim = /\s/u.test(fact) && !isRefusal(fact) && !PREAMBLE.test(fact) && !/[:?]$/u.test(fact);
  return { text: fact, wrote, claim };
}

/**
 * Each claim is checked against the story passages that share most of its words, and each cited story's
 * closest. A story entails a claim when a passage of it does. It disputes one when no passage entails it,
 * a passage holding `contradict_share` of its words contradicts it more strongly than it entails it, and
 * the story reports every figure the claim states: a story silent on a date cannot gainsay it. The claim
 * is supported when the entailing stories hold its figures and no story disputes it, or one entails it
 * strongly; contradicted when it is not supported and a story disputes it; else unconfirmed. A supported
 * claim cites the story the model wrote when that one entails it, else the story that entails it most and
 * holds its figures. Without a verifier every claim is unconfirmed. The verdicts are listed beside the
 * answer and score it; they never change its words.
 */
export async function checkAnswer(
  answer: string,
  stories: readonly CitableStory[],
  { judges, settings, stop }: {
    judges: Judges | null; settings: BrowserChatSettings["verify"]; stop: ReadonlySet<string>;
  },
): Promise<CheckedAnswer> {
  const parts = splitAnswer(answer).map(readSentence);
  const figures = stories.map(story => figuresOfStory(story.text));
  const pairs: { claim: number; story: number; premise: string; share: number }[] = [];
  if (judges) {
    const passages = stories.flatMap((story, at) => splitPassages(story.text).map(premise => ({ story: at, premise })));
    const held = passages.map(passage => contentStems(passage.premise, stop));
    const sharesOf = shareWords(held);
    for (const [claim, part] of parts.entries()) {
      if (!part.claim) continue;
      const words = [...contentStems(part.text, stop)];
      const weighted = sharesOf(new Set(words));
      const ranked = passages.map((passage, at) => ({
        claim, ...passage, weighted: weighted[at]!,
        share: words.filter(word => held[at]!.has(word)).length / Math.max(1, words.length),
      })).sort((a, b) => b.weighted - a.weighted);
      // A cited story is always read, at its closest passage.
      const cited = part.wrote.flatMap(number => ranked.find(one => one.story === number - 1) ?? []);
      pairs.push(...new Set([...ranked.slice(0, settings.passages), ...cited]));
    }
  }
  const judged: Entailment[] = judges && pairs.length > 0
    ? await judges.entailment(pairs.map(pair => [pair.premise, parts[pair.claim]!.text] as const)) : [];

  const sentences = parts.map((part, index): CheckedSentence => {
    const base = { text: part.text, wrote: part.wrote, claim: part.claim };
    if (!part.claim) {
      return {
        ...base, cites: [], supporting: [], assigned: false, verdict: null, entail: null, contradict: null,
        entail_from: null, contradict_from: null, disputing: [], flags: [],
      };
    }
    const entail = stories.map(() => 0);
    const contradict = stories.map(() => 0);
    const affirms = stories.map(() => false);
    const denies = stories.map(() => false);
    const readings = pairs.flatMap((pair, at) => (pair.claim === index ? [{ ...pair, ...judged[at]! }] : []));
    for (const read of readings) {
      entail[read.story] = Math.max(entail[read.story]!, read.entail);
      contradict[read.story] = Math.max(contradict[read.story]!, read.contradict);
      if (read.entail >= settings.entail_min && read.entail >= read.contradict) affirms[read.story] = true;
      if (read.contradict >= settings.contradict_min && read.contradict > read.entail
        && read.share >= settings.contradict_share) denies[read.story] = true;
    }
    // The passage behind a score, so a wrong verdict can be traced to it.
    const passageBehind = (score: "entail" | "contradict") => {
      const [top] = [...readings].sort((a, b) => b[score] - a[score]);
      return top ? { story: top.story + 1, passage: top.premise } : null;
    };
    const written = part.wrote.filter(number => number >= 1 && number <= stories.length);
    const stated = figuresIn(part.text);
    const holds = (numbers: readonly number[]) => stated.every(figure => numbers.some(n => figures[n - 1]!.has(figure)));
    const supporting = stories.map((_, at) => at + 1).filter(n => entail[n - 1]! >= settings.entail_min)
      .sort((a, b) => entail[b - 1]! - entail[a - 1]!);
    const disputing = stories.map((_, at) => at + 1)
      .filter(n => denies[n - 1] && !affirms[n - 1] && holds([n]));
    const disputed = disputing.length > 0;
    const strongest = supporting.length > 0 ? entail[supporting[0]! - 1]! : 0;
    const supported = supporting.length > 0 && holds(supporting) && (!disputed || strongest >= settings.strong_entail_min);
    let cites = written;
    if (supported) {
      const own = written.filter(n => supporting.includes(n));
      const best = supporting.find(n => holds([n]));
      cites = own.length > 0 && holds(own) ? own : best === undefined ? supporting : [best];
    }
    const worst = Math.max(0, ...contradict);
    const verdict = supported ? "supported" : disputed ? "contradicted" : "unconfirmed";
    const flags: SentenceFlag[] = [];
    if (written.length === 0) flags.push("uncited_sentence");
    // An uncited claim's figures are looked for in every story read.
    const figured = supported ? cites : written.length > 0 ? written : stories.map((_, at) => at + 1);
    if (!holds(figured)) flags.push("unsupported_number");
    if (!supported) flags.push("unsupported_sentence");
    if (verdict === "contradicted") flags.push("contradicted_sentence");
    const checked = readings.length > 0;
    return {
      ...base, cites, supporting, assigned: written.length === 0 && cites.length > 0, verdict,
      entail: checked ? Math.max(...entail) : null, contradict: checked ? worst : null,
      entail_from: passageBehind("entail"), contradict_from: passageBehind("contradict"), disputing, flags,
    };
  });
  return {
    sentences,
    refused: !sentences.some(sentence => sentence.claim) && sentences.some(sentence => isRefusal(sentence.text)),
    flags: [...new Set(sentences.flatMap(sentence => sentence.flags))],
  };
}
