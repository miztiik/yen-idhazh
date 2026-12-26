/** How does one question become a checked, cited answer from the stories chosen for it? */
import {
  buildMemoryMessages, fitAnswerPrompt, writeStoryText, type EarlierExchange, type PromptStory,
} from "./build-answer-prompt";
import { checkAnswer, type CheckedAnswer, type Embed } from "./check-answer";
import type { QuestionKind } from "./classify-question";
import type { HeadlineCount } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { ChatReply, LoadedChatModel } from "./load-chat-model";

/** A story chosen for an answer, with its committed search vector. */
export interface TurnStory extends PromptStory {
  vector: readonly number[] | null;
}

export type AnswerModel = Pick<LoadedChatModel, "reply" | "countTokens">;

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
}

/** An answer that code wrote: a count, or that the digest has no story to read. */
function writeByCode(answer: string, refused: boolean): ChatTurnResult {
  const sentence = { text: answer, wrote: [], cites: [], claim: false, similarity: null, flags: [] };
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
  { model, embed, settings, onText }: TurnOptions,
): Promise<ChatTurnResult> {
  if (turn.count) return writeByCode(turn.count.sentence, false);
  if (turn.stories.length === 0) return writeByCode(settings.not_covered_reply, true);
  const prompt = fitAnswerPrompt(turn, settings, model.countTokens);
  const stories = turn.stories.slice(0, prompt.stories);
  const reply = await model.reply(prompt.messages, {
    maxNewTokens: settings.output_tokens.answer, ...(onText ? { onText } : {}),
  });
  const citable = stories.map(story => ({
    date: story.date, item_id: story.item_id, vector: story.vector,
    text: writeStoryText(story, settings.story_chars_max),
  }));
  const checked = await checkAnswer(reply.answer, citable, embed, settings);
  return { prompt: reply.prompt, answer: reply.answer, stories, checked, timings: reply.timings };
}

/** What the model says from its own memory, shown apart from the cited answer. */
export function recallFromMemory(
  question: string, { model, settings, onText }: Omit<TurnOptions, "embed">,
): Promise<ChatReply> {
  return model.reply(buildMemoryMessages(question, settings), {
    maxNewTokens: settings.output_tokens.memory, ...(onText ? { onText } : {}),
  });
}
