/** Which messages does a model read for one question, and do they fit the token budget? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";
import type { QuestionKind } from "./classify-question";
import type { AnswerBudget, BrowserChatSettings } from "./declare-chat-config";
import type { QuestionType } from "./declare-turn-trace";
import type { ChatMessage } from "./load-chat-model";
import { spoken } from "./rewrite-query";
import { splitSentences } from "./split-sentences";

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
  /** "explain" for a model that can reason; "plain" for a small one, which copies long instructions back. */
  style: "explain" | "plain";
  /** The kind of answer asked for; null for an overview. */
  type: QuestionType | null;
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

/** The summary's opening sentences within `charsMax`, each whole, so none is read cut short. */
export function wholeSentences(summary: string, charsMax: number): string[] {
  // A space joins each sentence to the one before it, so the first brings none.
  let used = -1;
  return splitSentences(summary).filter((text, at) => (used += text.length + 1) <= charsMax || at === 0);
}

// Cut only when the first sentence alone is longer than the cap.
const summaryOf = (story: PromptStory, charsMax: number) =>
  cutAtWord(wholeSentences(unbracket(oneLine(story.summary)), charsMax).join(" "), charsMax);

const bylineOf = (story: PromptStory) =>
  `${unbracket(oneLine(story.source_name))}, ${longDate.format(new Date(story.published_at ?? `${story.date}T00:00:00Z`))}`;

/** A story's title, source and day, then the summary the model reads: what the verifier checks against. */
export function writeStoryText(story: PromptStory, charsMax: number): string {
  const title = cutAtWord(unbracket(oneLine(story.title)), charsMax);
  return [title, bylineOf(story), summaryOf(story, charsMax)].filter(Boolean).join("\n");
}

/** A story as the model reads it: its number, title, source and day, then its summary. */
const writeStoryBlock = (story: PromptStory, number: number, charsMax: number) =>
  [`[${number}] ${unbracket(oneLine(story.title))} (${bylineOf(story)})`, summaryOf(story, charsMax)]
    .filter(Boolean).join("\n");

/** A greeting, or a question about the assistant: answered without stories. */
export function buildChatMessages(question: string, settings: BrowserChatSettings): ChatMessage[] {
  return [
    { role: "system", content: settings.prompts.chat_system.replaceAll("{name}", settings.name) },
    { role: "user", content: oneLine(question) },
  ];
}

/** What the answer must do: cover what its question type needs, or give a short answer. */
function instructionFor(turn: PromptTurn, { prompts }: BrowserChatSettings): string {
  const explain = turn.style === "explain";
  if (turn.kind === "overview") return explain ? prompts.explain_overview_instruction : prompts.overview_instruction;
  if (explain) return `${prompts.type_instructions[turn.type ?? "what"]} ${prompts.closing}`;
  return turn.type === "why" ? prompts.plain_why_instruction : prompts.plain_instruction;
}

export function buildAnswerMessages(turn: PromptTurn, settings: BrowserChatSettings, charsMax: number): ChatMessage[] {
  const { prompts } = settings;
  const blocks = turn.stories.map((story, at) => writeStoryBlock(story, at + 1, charsMax));
  // Only the reader's words sit beside the question: a model's rewrite may echo a story's title.
  const context = turn.earlier ? `\n(Asked after: ${oneLine(spoken(turn.earlier))})` : "";
  const system = turn.style === "explain" ? prompts.answer_system : prompts.plain_system;
  return [
    { role: "system", content: system.replaceAll("{today}", longDate.format(new Date(`${turn.today}T00:00:00Z`))) },
    {
      role: "user",
      content: `${untrustedBlock(blocks.join("\n\n"))}\n\nQuestion: ${oneLine(spoken(turn.question))}${context}\n`
        + instructionFor(turn, settings),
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
