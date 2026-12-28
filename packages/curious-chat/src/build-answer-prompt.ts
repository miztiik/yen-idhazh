/** Which messages does a model read for one question, and do they fit the token budget? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";
import type { QuestionKind } from "./classify-question";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { Evidence } from "./declare-turn-trace";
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

export interface AnswerPrompt {
  messages: ChatMessage[];
  /** The stories in the prompt, in citation order: the first is [1]. */
  stories: number;
  /** The evidence sentences in the prompt. */
  evidence: Evidence[];
  tokens: number;
}

export interface PromptTurn {
  question: string;
  /** The reader's previous words, for a follow-up. */
  earlier: string | null;
  kind: QuestionKind;
  stories: readonly PromptStory[];
  evidence: readonly Evidence[];
  /** True when the model may reply that the stories do not cover the question. */
  mayRefuse: boolean;
  /** Today's UTC day, as YYYY-MM-DD. */
  today: string;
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

const bylineOf = (story: PromptStory) =>
  `${unbracket(oneLine(story.source_name))}, ${longDate.format(new Date(story.published_at ?? `${story.date}T00:00:00Z`))}`;

/** A story's title, source, day and summary, capped together at `charsMax`: what the verifier checks against. */
export function writeStoryText(story: PromptStory, charsMax: number): string {
  const title = cutAtWord(unbracket(oneLine(story.title)), charsMax);
  const summary = cutAtWord(unbracket(oneLine(story.summary)), Math.max(0, charsMax - title.length));
  return [title, bylineOf(story), summary].filter(Boolean).join("\n");
}

/** A story as the model reads it: its title, source and day, then its evidence sentences. */
function writeStoryBlock(story: PromptStory, sentences: readonly string[], number: number): string {
  return [`[${number}] ${unbracket(oneLine(story.title))} (${bylineOf(story)})`,
    ...sentences.map(sentence => `- ${unbracket(oneLine(sentence))}`)].join("\n");
}

export function buildAnswerMessages(turn: PromptTurn, settings: BrowserChatSettings): ChatMessage[] {
  const { prompts } = settings;
  const blocks = turn.stories.map((story, at) =>
    writeStoryBlock(story, turn.evidence.filter(one => one.story === at + 1).map(one => one.text), at + 1));
  const overview = turn.kind === "overview";
  // Only the reader's words sit beside the question: a model's rewrite may echo a story's title.
  const context = turn.earlier ? `\n(Asked after: ${oneLine(turn.earlier)})` : "";
  const instruction = overview ? prompts.overview_instruction : prompts.answer_instruction;
  const system = [prompts.answer_system, ...(turn.mayRefuse ? [prompts.refusal_instruction] : [])].join("\n")
    .replaceAll("{today}", longDate.format(new Date(`${turn.today}T00:00:00Z`)))
    .replaceAll("{not_covered}", settings.not_covered_reply);
  return [
    { role: "system", content: system },
    {
      role: "user",
      content: `${untrustedBlock(blocks.join("\n\n"))}\n\nQuestion: ${oneLine(turn.question)}${context}\n${instruction}`,
    },
  ];
}

/**
 * The prompt of one answer, cut until it leaves `answerTokens` for the answer: first the weakest
 * sentence of a story that has others, then the story ranked last.
 */
export async function fitAnswerPrompt(
  turn: PromptTurn,
  settings: BrowserChatSettings,
  countTokens: (messages: ChatMessage[]) => number | Promise<number>,
  answerTokens: number = settings.output_tokens.answer,
): Promise<AnswerPrompt> {
  const room = settings.context_tokens - answerTokens;
  let stories = [...turn.stories];
  let evidence = [...turn.evidence];
  for (;;) {
    const messages = buildAnswerMessages({ ...turn, stories, evidence }, settings);
    const tokens = await countTokens(messages);
    if (tokens <= room) return { messages, stories: stories.length, evidence, tokens };
    const spare = evidence.filter(one => evidence.filter(other => other.story === one.story).length > 1)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0) || b.story - a.story)[0];
    if (spare) evidence = evidence.filter(one => one !== spare);
    else if (stories.length > 1) {
      stories = stories.slice(0, -1);
      evidence = evidence.filter(one => one.story <= stories.length);
    } else throw new Error("The question does not fit the model's context");
  }
}

/** The memory call reads no story, so what it says is the model's own memory. */
export function buildMemoryMessages(question: string, settings: BrowserChatSettings): ChatMessage[] {
  return [
    { role: "system", content: settings.prompts.memory_system },
    { role: "user", content: oneLine(question) },
  ];
}
