/** Which messages does a model read for one question, and do they fit the token budget? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";
import type { QuestionKind } from "./classify-question";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { ChatMessage } from "./load-chat-model";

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

/** An earlier question and the sentences of its answer that passed every check, oldest first. */
export interface EarlierExchange {
  question: string;
  supported: readonly string[];
}

export interface AnswerPrompt {
  messages: ChatMessage[];
  /** The stories in the prompt, in citation order: the first is [1]. */
  stories: number;
  tokens: number;
}

const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// Cleaned first, then joined to one line, so a story can write neither a new story nor a new question.
const oneLine = (text: string) => sanitizeText(text).replace(/\s+/gu, " ").trim();
// Only our numbering may be in brackets, so a story cannot name a citation.
const unbracket = (text: string) => text.replace(/\[\s*(\d+(?:\s*[,;]\s*\d+)*)\s*\]/gu, "($1)");

function cutAtWord(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : text.slice(0, limit)).trimEnd();
}

/** What a model reads of one story: its title, source, day and summary, capped together at `charsMax`. */
export function writeStoryText(story: PromptStory, charsMax: number): string {
  const title = cutAtWord(unbracket(oneLine(story.title)), charsMax);
  const summary = cutAtWord(unbracket(oneLine(story.summary)), Math.max(0, charsMax - title.length));
  const day = longDate.format(new Date(story.published_at ?? `${story.date}T00:00:00Z`));
  return [title, `${unbracket(oneLine(story.source_name))}, ${day}`, summary].filter(Boolean).join("\n");
}

export function buildAnswerMessages(
  { question, kind, storyTexts, earlier }: {
    question: string; kind: QuestionKind; storyTexts: readonly string[]; earlier: readonly EarlierExchange[];
  },
  settings: BrowserChatSettings,
): ChatMessage[] {
  const parts = [untrustedBlock(storyTexts.map((text, index) => `[${index + 1}] ${text}`).join("\n\n"))];
  const asked = earlier.map(exchange => `"${oneLine(exchange.question)}"`);
  if (asked.length > 0) parts.push(`Earlier questions: ${asked.join(", then ")}.`);
  // The last answer was written from stories, so it is fenced as they are.
  const said = earlier.at(-1)?.supported.map(oneLine).filter(Boolean) ?? [];
  if (said.length > 0) parts.push(`Your last answer:\n${untrustedBlock(said.join(" "))}`);
  const instruction = kind === "overview"
    ? settings.prompts.overview_instruction
    : settings.prompts.answer_instruction;
  parts.push(`Question: ${oneLine(question)}\n${instruction}`);
  return [
    { role: "system", content: settings.prompts.answer_system.replaceAll("{not_covered}", settings.not_covered_reply) },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/**
 * The prompt of one answer, cut until it leaves `answerTokens` for the answer: first the last
 * answer's sentences, then the oldest question, then the story ranked last. Only the last two
 * questions are read.
 */
export async function fitAnswerPrompt(
  turn: { question: string; kind: QuestionKind; stories: readonly PromptStory[]; earlier: readonly EarlierExchange[] },
  settings: BrowserChatSettings,
  countTokens: (messages: ChatMessage[]) => number | Promise<number>,
  answerTokens: number = settings.output_tokens.answer,
): Promise<AnswerPrompt> {
  const room = settings.context_tokens - answerTokens;
  const storyTexts = turn.stories.map(story => writeStoryText(story, settings.story_chars_max));
  let earlier = turn.earlier.slice(-2).map(exchange => ({ ...exchange }));
  for (;;) {
    const messages = buildAnswerMessages({ ...turn, storyTexts, earlier }, settings);
    const tokens = await countTokens(messages);
    if (tokens <= room) return { messages, stories: storyTexts.length, tokens };
    const last = earlier.at(-1);
    if (last && last.supported.length > 0) last.supported = last.supported.slice(0, -1);
    else if (earlier.length > 0) earlier = earlier.slice(1);
    else if (storyTexts.length > 1) storyTexts.pop();
    else throw new Error("The question does not fit the model's context");
  }
}

/** The memory call reads no story, so what it says is the model's own memory. */
export function buildMemoryMessages(question: string, settings: BrowserChatSettings): ChatMessage[] {
  return [
    { role: "system", content: settings.prompts.memory_system },
    { role: "user", content: oneLine(question) },
  ];
}
