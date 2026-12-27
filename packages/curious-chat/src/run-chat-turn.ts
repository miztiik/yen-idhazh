/** How does one question become a checked, cited answer from the stories chosen for it? */
import {
  buildMemoryMessages, fitAnswerPrompt, writeStoryText, type EarlierExchange, type PromptStory,
} from "./build-answer-prompt";
import { checkAnswer, type CheckedAnswer, type Embed } from "./check-answer";
import type { QuestionKind } from "./classify-question";
import type { HeadlineCount } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { ChatMessage, ChatReply, LoadedChatModel, ReplyOptions } from "./load-chat-model";

/** A story chosen for an answer, with its committed search vector. */
export interface TurnStory extends PromptStory {
  vector: readonly number[] | null;
}

/** The model a turn writes with: a `LoadedChatModel`, or a worker that holds one. */
export interface AnswerModel {
  reply: LoadedChatModel["reply"];
  countTokens(messages: ChatMessage[]): number | Promise<number>;
  maxOutputTokens: LoadedChatModel["maxOutputTokens"];
}

export interface ChatTurnResult {
  /** The rendered prompt; null when code wrote the answer. */
  prompt: string | null;
  answer: string;
  /** The stories in the prompt, in citation order. */
  stories: readonly TurnStory[];
  checked: CheckedAnswer;
  timings: ChatReply["timings"] | null;
}

export interface TurnOptions {
  model: AnswerModel;
  embed: Embed;
  settings: BrowserChatSettings;
  onText?: (text: string) => void;
  /** Stops the writing; the words written until then are still checked and cited. */
  signal?: AbortSignal;
}

const replyOptions = (maxNewTokens: number, { onText, signal }: Pick<TurnOptions, "onText" | "signal">) =>
  ({ maxNewTokens, ...(onText ? { onText } : {}), ...(signal ? { signal } : {}) }) satisfies ReplyOptions;

/** The most tokens one reply may write: the model file's own limit, else the chat settings'. */
export const outputLimit = (
  ownLimit: number | undefined, settings: BrowserChatSettings, reply: keyof BrowserChatSettings["output_tokens"],
) => ownLimit ?? settings.output_tokens[reply];

/** An answer that code wrote: a count, or that the digest has no story to read. */
function writeByCode(answer: string, refused: boolean): ChatTurnResult {
  const sentence = { text: answer, wrote: [], cites: [], assigned: false, claim: false, similarity: null, flags: [] };
  return {
    prompt: null, answer, stories: [], timings: null,
    checked: { sentences: [sentence], refused, flags: [], cited: [] },
  };
}

export async function runChatTurn(
  turn: {
    question: string;
    kind: QuestionKind;
    /** Set for a count, whose sentence code wrote. */
    count: HeadlineCount | null;
    stories: readonly TurnStory[];
    earlier: readonly EarlierExchange[];
  },
  options: TurnOptions,
): Promise<ChatTurnResult> {
  const { model, embed, settings } = options;
  if (turn.count) return writeByCode(turn.count.sentence, false);
  if (turn.stories.length === 0) return writeByCode(settings.not_covered_reply, true);
  const limit = outputLimit(model.maxOutputTokens, settings, "answer");
  const prompt = await fitAnswerPrompt(turn, settings, messages => model.countTokens(messages), limit);
  const stories = turn.stories.slice(0, prompt.stories);
  const reply = await model.reply(prompt.messages, replyOptions(limit, options));
  const citable = stories.map(story => ({
    date: story.date, item_id: story.item_id, vector: story.vector,
    text: writeStoryText(story, settings.story_chars_max),
  }));
  const checked = await checkAnswer(reply.answer, citable, embed, settings);
  return { prompt: reply.prompt, answer: reply.answer, stories, checked, timings: reply.timings };
}

/** What the model says from its own memory, shown apart from the cited answer. */
export function recallFromMemory(question: string, options: Omit<TurnOptions, "embed">): Promise<ChatReply> {
  const { model, settings } = options;
  const limit = outputLimit(model.maxOutputTokens, settings, "memory");
  return model.reply(buildMemoryMessages(question, settings), replyOptions(limit, options));
}
