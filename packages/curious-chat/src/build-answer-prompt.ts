/** Which messages does a model read for one question, and do they fit the token budget? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { findPhrase, topicWords, type QuestionKind } from "./classify-question";
import { cleanLine } from "./clean-line";
import type { AnswerBudget, BrowserChatSettings } from "./declare-chat-config";
import type { QuestionType } from "./declare-turn-trace";
import type { ChatMessage } from "./load-chat-model";
import { spoken } from "./rewrite-query";
import { splitSentences } from "./split-sentences";
import { splitWords, stemWord } from "./split-words";

/** One published story, as the day payload holds it. */
export interface PromptStory {
  date: string;
  item_id: string;
  title: string;
  summary: string;
  source_name: string;
  /** Null when the source gave none; the story then carries the day the digest published it. */
  published_at: string | null;
}

export interface AnswerPrompt {
  messages: ChatMessage[];
  /** The stories in the prompt; a citation [n] names the nth. */
  stories: number;
  tokens: number;
}

export interface PromptTurn {
  question: string;
  /** The reader's previous words, for a follow-up. */
  earlier: string | null;
  kind: QuestionKind;
  stories: readonly PromptStory[];
  /** Today's UTC day, as YYYY-MM-DD. */
  today: string;
  /** The kind of answer asked for; null for an overview. */
  type: QuestionType | null;
}

const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// A story cannot name a citation: the model may copy its brackets into the answer.
const unbracket = (text: string) => text.replace(/\[\s*(\d+(?:\s*[,;]\s*\d+)*)\s*\]/gu, "($1)");

function cutAtWord(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : text.slice(0, limit)).trimEnd();
}

/** The summary's opening sentences within `charsMax`, each whole, so none is read cut short. */
export function wholeSentences(summary: string, charsMax: number): string[] {
  // A space joins each sentence to the one before it, so the first brings none.
  let used = -1;
  return splitSentences(summary).filter((text, at) => (used += text.length + 1) <= charsMax || at === 0);
}

/** The summary as the model reads it, cut mid-sentence only when the first sentence alone passes the cap. */
export const summaryOf = (story: PromptStory, charsMax: number) =>
  cutAtWord(wholeSentences(unbracket(cleanLine(story.summary)), charsMax).join(" "), charsMax);

const bylineOf = (story: PromptStory) =>
  `${unbracket(cleanLine(story.source_name))}, ${longDate.format(new Date(story.published_at ?? `${story.date}T00:00:00Z`))}`;

/** A story's title, source and day, then the summary the model reads: what the verifier checks against. */
export function writeStoryText(story: PromptStory, charsMax: number): string {
  const title = cutAtWord(unbracket(cleanLine(story.title)), charsMax);
  return [title, bylineOf(story), summaryOf(story, charsMax)].filter(Boolean).join("\n");
}

/** A story as the model reads it: title, source and day, then summary. Code numbers the citations itself. */
const writeStoryBlock = (story: PromptStory, charsMax: number) =>
  [`${unbracket(cleanLine(story.title))} (${bylineOf(story)})`, summaryOf(story, charsMax)].filter(Boolean).join("\n");

/** A greeting, or a question about the assistant: answered without stories. */
export function buildChatMessages(question: string, settings: BrowserChatSettings): ChatMessage[] {
  return [
    { role: "system", content: settings.prompts.chat_system.replaceAll("{name}", settings.name) },
    { role: "user", content: cleanLine(question) },
  ];
}

/** Asks for the dispute to be named when a story's sentence denies or doubts something about the question. */
function disputeNote(turn: PromptTurn, settings: BrowserChatSettings, charsMax: number): string {
  const { dispute_words, dispute_note } = settings.prompts;
  const subject = new Set(topicWords(`${turn.earlier ?? ""} ${turn.question}`, settings).map(word => stemWord(word.text)));
  const disputed = turn.stories.some(story =>
    [story.title, ...wholeSentences(cleanLine(story.summary), charsMax)].some(sentence => {
      const words = splitWords(sentence);
      return findPhrase(words, dispute_words) !== null && words.some(word => subject.has(stemWord(word.text)));
    }));
  return disputed ? ` ${dispute_note}` : "";
}

/** Asks for every part to be answered when the question asks more than one thing. */
function partsNote(question: string, settings: BrowserChatSettings): string {
  const { part_words, parts_note } = settings.prompts;
  // A part opens the question, or follows punctuation, a spaced dash, "and" or "or".
  const opening = new RegExp(
    String.raw`(?:^|[?.;,:]|\s[-\u2013\u2014]\s|\b(?:and|or)\b)\s*(?:${part_words.join("|")})\b`, "giu");
  return (question.match(opening)?.length ?? 0) > 1 ? ` ${parts_note}` : "";
}

/** What the answer must cover for its question type, then its shape. */
function instructionFor(turn: PromptTurn, settings: BrowserChatSettings, charsMax: number): string {
  const { prompts } = settings;
  const cover = turn.kind === "overview"
    ? prompts.overview_instruction : prompts.type_instructions[turn.type ?? "what"];
  return `${cover}${partsNote(turn.question, settings)}${disputeNote(turn, settings, charsMax)}\n${prompts.closing}`;
}

export function buildAnswerMessages(turn: PromptTurn, settings: BrowserChatSettings, charsMax: number): ChatMessage[] {
  const { prompts } = settings;
  const blocks = turn.stories.map(story => writeStoryBlock(story, charsMax));
  // Only the reader's words sit beside the question: a model's rewrite may echo a story's title.
  const context = turn.earlier ? `\n(Asked after: ${cleanLine(spoken(turn.earlier))})` : "";
  const today = longDate.format(new Date(`${turn.today}T00:00:00Z`));
  return [
    { role: "system", content: prompts.answer_system.replaceAll("{today}", today) },
    {
      role: "user",
      content: `${untrustedBlock(blocks.join("\n\n"))}\n\nQuestion: ${cleanLine(spoken(turn.question))}${context}\n`
        + instructionFor(turn, settings, charsMax),
    },
  ];
}

/** The prompt of one answer, with the last-ranked stories left out until `answerTokens` remain. */
export async function fitAnswerPrompt(
  turn: PromptTurn,
  settings: BrowserChatSettings,
  budget: AnswerBudget,
  countTokens: (messages: ChatMessage[]) => number | Promise<number>,
  answerTokens: number = budget.answer_tokens,
): Promise<AnswerPrompt> {
  const room = budget.context_tokens - answerTokens;
  for (let count = turn.stories.length; ; count -= 1) {
    const messages = buildAnswerMessages(
      { ...turn, stories: turn.stories.slice(0, count) }, settings, budget.story_chars);
    const tokens = await countTokens(messages);
    if (tokens <= room) return { messages, stories: count, tokens };
    if (count <= 1) throw new Error("The question does not fit the model's context");
  }
}
