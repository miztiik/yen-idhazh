/** What does the reader want to know, and is it something to search the stories for? */
import { findPhrase } from "./classify-question";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { QueryStage, QuestionType } from "./declare-turn-trace";
import type { ChatReply, LoadedChatModel, ReplyOptions } from "./load-chat-model";
import { readIntent, type ReadIntent } from "./read-intent";
import type { RememberedTurn } from "./record-chat-turn";
import { buildIntentMessages } from "./rewrite-query";
import { planStories, type StoryPlan } from "./select-stories";
import { splitWords } from "./split-words";

export interface Route {
  /** How the stories are searched; unused for plain small talk. */
  plan: StoryPlan;
  /** Null when the question is not searched by meaning: small talk, an overview or a count. */
  query: QueryStage | null;
  /**
   * "plain": small talk by the listed phrases. "if_unanswered": the model called it small talk, which
   * holds only when no story answers it, so a news question is never chatted away.
   */
  chat: "plain" | "if_unanswered" | null;
  /** The kind of answer to write; null when there is no query. */
  type: QuestionType | null;
  /** The model's searches, ranked beside the question's own words. */
  searches: string[];
}

export interface RouteRequest {
  question: string;
  /** The previous turn, which a follow-up points back to. */
  earlier: RememberedTurn | null;
  /** True for a question suggested under the last answer. */
  followUp?: boolean;
  /** Today's UTC day, as YYYY-MM-DD. */
  today: string;
}

export interface QueryModel {
  reply: LoadedChatModel["reply"];
  reasoningTokens: LoadedChatModel["reasoningTokens"];
}

/** The type the question's own words name, by the first listed group they hold. */
function typeByWords(question: string, settings: BrowserChatSettings): QuestionType | null {
  const words = splitWords(question);
  return settings.intent.type_words.find(group => findPhrase(words, group.words) !== null)?.type ?? null;
}

export async function routeQuestion(
  { question, earlier, today, followUp = false }: RouteRequest, model: QueryModel, settings: BrowserChatSettings,
  stream: Pick<ReplyOptions, "onText" | "signal"> = {},
): Promise<Route> {
  const plan = planStories(question, { earlier, today, settings, followUp });
  if (plan.kind === "chat") return { plan, query: null, chat: "plain", type: null, searches: [] };
  if (plan.kind !== "question" && plan.kind !== "follow_up") {
    return { plan, query: null, chat: null, type: null, searches: [] };
  }
  const followed = plan.kind === "follow_up" ? earlier : null;
  const context = followed ? `${followed.question} ${followed.title ?? ""}` : "";
  let reply: ChatReply | null = null;
  let read: ReadIntent | null = null;
  if (settings.intent.enabled && plan.window) {
    const messages = buildIntentMessages(
      question, followed && { question: followed.question, title: followed.title }, settings);
    const think = settings.intent.think && model.reasoningTokens > 0;
    const maxNewTokens = settings.intent.output_tokens + (think ? model.reasoningTokens : 0);
    const prefill = think ? "" : settings.intent.prefill;
    reply = await model.reply(messages, { maxNewTokens, think, ...(prefill ? { prefill } : {}), ...stream });
    read = readIntent(reply.answer, question, context, settings);
  }
  // Small talk the model names holds only when no story answers; a follow-up points back to the news.
  const chat = read?.chat && !followed ? "if_unanswered" as const : null;
  const rejected = read?.chat && followed ? "small talk, for a follow-up" : read?.rejected ?? null;
  const rewrite = read?.question ?? null;
  const searches = read?.searches ?? [];
  const type = typeByWords(question, settings) ?? read?.type ?? "what";
  const searched = planStories(question, {
    earlier, today, settings, searches, followUp, ...(rewrite ? { rewrite } : {}),
  });
  return {
    plan: searched, chat, type, searches,
    query: {
      original: question, model_reply: reply?.answer ?? null, reasoning: reply?.reasoning ?? null,
      timings: reply?.timings ?? null, intent: read?.intent ?? null, type, rewrite, searches, rejected,
      standalone: rewrite ?? (followed ? plan.queries.at(-1) ?? question : question),
      searched: searched.queries,
    },
  };
}
