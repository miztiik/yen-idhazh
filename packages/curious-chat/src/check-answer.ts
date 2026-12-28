/** Which sentences of an answer do its stories support or contradict? */
import type { StoryRef } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { CheckedSentence, Evidence, SENTENCE_FLAGS } from "./declare-turn-trace";
import { namesAddress } from "./find-address";
import type { Entailment, Judges } from "./load-helper-models";
import { splitSentences } from "./split-sentences";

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
  /** Stories the supported claims cite, in the order first cited. */
  cited: StoryRef[];
}

export interface CitableStory extends StoryRef {
  title: string;
  /** What the story says, as the verifier reads it: title, source, day and summary. */
  text: string;
}

const NUMBER_LIST = String.raw`\d{1,3}(?:\s*(?:,|;|&|and)\s*\d{1,3})*`;
const MARK = new RegExp(String.raw`\[\s*(?:(?:story|stories)\s+)?(${NUMBER_LIST})\s*\]`, "giu");
// A mark written after the full stop belongs to the sentence before it.
const MARKS_AFTER_STOP = new RegExp(
  String.raw`([.!?]["'\u201d\u2019)]*)[ \t]*((?:\[\s*(?:(?:story|stories)\s+)?${NUMBER_LIST}\s*\][ \t]*)+)`, "giu");
// A line break tag or an echoed fence marker states nothing.
const MARKUP = /<\/?[a-z]+\s*\/?>|<<<[A-Z_]+>>>/giu;
// A story's credit as the prompt writes it, "Mint, 25 December 2026", which a model copies.
const CREDIT_DAY = String.raw`,\s*\d{1,2} \p{Lu}\p{Ll}+ \d{4}`;
const CREDIT = new RegExp(
  String.raw`\s*\([^()]*${CREDIT_DAY}\)|^[^.!?()]{1,60}${CREDIT_DAY}\s+[\u2013\u2014-]\s+`, "gu");

export function splitAnswer(answer: string): AnswerSentence[] {
  const joined = answer.replace(MARKUP, " ")
    .replace(MARKS_AFTER_STOP, (_, stop: string, marks: string) => ` ${marks.trim()}${stop} `);
  const sentences: AnswerSentence[] = [];
  for (const part of splitSentences(joined)) {
    const wrote = [...part.matchAll(MARK)].flatMap(mark => mark[1]!.match(/\d+/gu)!.map(Number));
    const text = part
      .replace(MARK, " ")
      .replace(/^\s*(?:[-*\u2022#]+|\d{1,2}[.)])\s+/u, "")
      .replace(/\*\*|__|`/gu, "")
      .replace(CREDIT, "")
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

// The ways English says the stories hold no answer, as a closed list; "but" or "however" adds a claim.
const REFUSALS = [
  /\b(?:digest|stories|story|articles?|sources?|evidence|text|information|summaries)\b[^.]{0,80}?\b(?:do|does|did)(?:\s+not|n['\u2019]t)\s+(?:\w+ly\s+)?(?:cover|mention|say|include|contain|answer|address|provide|discuss|report|state|specify|give|talk|tell|offer|have)\b/iu,
  /\b(?:none|neither) of the (?:\w+ )?(?:stories|articles|sources)\b/iu,
  /\b(?:there is|there['\u2019]s) (?:no|not any) (?:information|evidence|mention|story|news|coverage)\b/iu,
  /\b(?:is|are|was|were) not (?:covered|mentioned|discussed|included|reported|addressed)\b[^.]{0,60}\b(?:digest|stories|story|articles?|sources?|evidence|text)\b/iu,
  /\bnot (?:covered )?in the (?:digest|stories|evidence)\b/iu,
  /^I (?:do not|don['\u2019]t|cannot|can['\u2019]t) (?:know|tell|say|confirm|determine|answer)\b/iu,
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

const dot = (left: readonly number[], right: readonly number[]) =>
  left.reduce((sum, value, index) => sum + value * right[index]!, 0);

// "Yes" or "No" before a stop or comma answers the question; "the evidence states that", "based on the
// news reports," and "the answer is" point at the prompt. What follows is the fact that is checked.
// "No new tolls" keeps its "No".
const LEAD = /^(?:yes|no)(?:\s*[,.:;!\u2014]\s*|\s+-\s+|$)/iu;
const POINTED = String.raw`(?:the )?(?:news )?(?:evidence|stories|story|sources?|reports?)`;
const ATTRIBUTION = new RegExp(
  String.raw`^(?:(?:according to|based on) ${POINTED}\s*,\s*`
  + String.raw`|${POINTED} (?:states?|suggests?|says?|shows?|indicates?|reports?)(?: that)?\s+`
  + String.raw`|the answer(?: to (?:your|the) question)? is that\s+)`, "iu");
// Talk about the answering itself, such as "Okay, here is my response:", states nothing about the news.
const PREAMBLE = /^(?:okay|ok|sure|certainly|alright|great)\b[^.]*\b(?:question|response|answer|instructions|guidelines|text)\b/iu;

/** A written sentence without its leading words about the question; "Yes" or "No" alone claims nothing. */
function readSentence({ text, wrote }: AnswerSentence): AnswerSentence & { claim: boolean } {
  const stripped = text.replace(LEAD, "").replace(ATTRIBUTION, "");
  if (stripped === "") return { text, wrote, claim: false };
  const fact = stripped.replace(/^\p{Ll}/u, letter => letter.toUpperCase());
  return { text: fact, wrote, claim: !isRefusal(fact) && !PREAMBLE.test(fact) && !fact.endsWith(":") };
}

/**
 * Each claim is checked against the texts of the stories it cites, and every other story text and
 * evidence sentence near it in meaning.
 * A story disputes a claim when it contradicts it more strongly than it entails it and reports every
 * figure the claim states: a story silent on a date cannot gainsay it. The claim is supported when the
 * entailing stories hold its figures and no story disputes it, or one entails it strongly;
 * contradicted when it is not supported and a story disputes it; else unconfirmed. A supported claim
 * cites the story the model wrote when that one entails it, else the story that entails it most and
 * holds its figures. Without a verifier every claim is unconfirmed.
 */
export async function checkAnswer(
  answer: string,
  stories: readonly CitableStory[],
  evidence: readonly Evidence[],
  { judges, embed, settings }: { judges: Judges | null; embed: Embed; settings: BrowserChatSettings["verify"] },
): Promise<CheckedAnswer> {
  const parts = splitAnswer(answer).map(readSentence);
  const figures = stories.map(story => figuresOfStory(story.text));
  const premises = stories.flatMap((story, at) => [
    story.text, ...evidence.filter(one => one.story === at + 1).map(one => `${story.title}. ${one.text}`),
  ].map(text => ({ story: at, text })));
  const pairs: { claim: number; story: number; premise: string }[] = [];
  if (judges) {
    const vectors: (readonly number[])[] = [];
    for (const premise of premises) vectors.push(await embed(premise.text));
    for (const [claim, part] of parts.entries()) {
      if (!part.claim) continue;
      const vector = await embed(part.text);
      premises.forEach((premise, at) => {
        // A cited story is always read: a short claim can be far in meaning from the story that states it.
        if (part.wrote.includes(premise.story + 1) || dot(vector, vectors[at]!) >= settings.premise_similarity_min) {
          pairs.push({ claim, story: premise.story, premise: premise.text });
        }
      });
    }
  }
  const judged: Entailment[] = judges && pairs.length > 0
    ? await judges.entailment(pairs.map(pair => [pair.premise, parts[pair.claim]!.text] as const)) : [];

  const sentences = parts.map((part, index): CheckedSentence => {
    const base = { text: part.text, wrote: part.wrote, claim: part.claim };
    if (!part.claim) {
      return { ...base, cites: [], supporting: [], assigned: false, verdict: null, entail: null, contradict: null, flags: [] };
    }
    const entail = stories.map(() => 0);
    const contradict = stories.map(() => 0);
    pairs.forEach((pair, at) => {
      if (pair.claim !== index) return;
      entail[pair.story] = Math.max(entail[pair.story]!, judged[at]!.entail);
      contradict[pair.story] = Math.max(contradict[pair.story]!, judged[at]!.contradict);
    });
    const written = part.wrote.filter(number => number >= 1 && number <= stories.length);
    const stated = figuresIn(part.text);
    const holds = (numbers: readonly number[]) => stated.every(figure => numbers.some(n => figures[n - 1]!.has(figure)));
    const supporting = stories.map((_, at) => at + 1).filter(n => entail[n - 1]! >= settings.entail_min)
      .sort((a, b) => entail[b - 1]! - entail[a - 1]!);
    const disputed = stories.some((_, at) =>
      contradict[at]! >= settings.contradict_min && contradict[at]! > entail[at]! && holds([at + 1]));
    const strongest = supporting.length > 0 ? entail[supporting[0]! - 1]! : 0;
    // A story can plant a link, so a claim naming one is never shown.
    const supported = !namesAddress(part.text) && supporting.length > 0 && holds(supporting)
      && (!disputed || strongest >= settings.strong_entail_min);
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
    if (!holds(supported ? cites : written)) flags.push("unsupported_number");
    if (!supported) flags.push("unsupported_sentence");
    if (verdict === "contradicted") flags.push("contradicted_sentence");
    const checked = pairs.some(pair => pair.claim === index);
    return {
      ...base, cites, supporting, assigned: written.length === 0 && cites.length > 0, verdict,
      entail: checked ? Math.max(...entail) : null, contradict: checked ? worst : null, flags,
    };
  });
  const cited = [...new Set(sentences.filter(one => one.verdict === "supported").flatMap(one => one.cites))]
    .map(number => ({ date: stories[number - 1]!.date, item_id: stories[number - 1]!.item_id }));
  return {
    sentences,
    refused: !sentences.some(sentence => sentence.claim) && sentences.some(sentence => isRefusal(sentence.text)),
    flags: [...new Set(sentences.flatMap(sentence => sentence.flags))],
    cited,
  };
}
