/** What does the reader want to know, and do the stories answer it or is it just chat? */
import { classifyQuestion } from "./classify-question";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { QueryStage } from "./declare-turn-trace";
import type { LoadedChatModel } from "./load-chat-model";
import { readDateWords } from "./parse-time-window";
import type { RememberedTurn } from "./record-chat-turn";
import { acceptRewrite, buildRewriteMessages } from "./rewrite-query";
import { planStories, type StoryPlan } from "./select-stories";
import { splitWords } from "./split-words";

/** What the query prompt asks the model to reply when the reader is only chatting. */
const CHAT_REPLY = "CHAT";

export interface Route {
  /** How the stories are searched; unused for chat. */
  plan: StoryPlan;
  /** Null when no model was asked. */
  query: QueryStage | null;
  /** A greeting, or a question about the assistant, which reads no story. */
  chat: boolean;
}

export interface RouteRequest {
  question: string;
  /** The previous turn, which a follow-up points back to. */
  earlier: RememberedTurn | null;
  /** Today's UTC day, as YYYY-MM-DD. */
  today: string;
}

export interface QueryModel {
  reply: LoadedChatModel["reply"];
  reasoningTokens: LoadedChatModel["reasoningTokens"];
}

const saysChat = (reply: string) =>
  (reply.trim().split("\n")[0] ?? "").replace(/[^\p{L}]/gu, "").toUpperCase() === CHAT_REPLY;

// Small talk names nothing, so a chat reply is refused for a question with a date, a number or a name.
const namesSomething = (question: string) => readDateWords(question).periods.length > 0
  || splitWords(question).some((word, at) => word.acronym || /\p{N}/u.test(word.written)
    || (at > 0 && word.text !== "i" && /^\p{Lu}/u.test(word.written)));

export async function routeQuestion(
  { question, earlier, today }: RouteRequest, model: QueryModel, settings: BrowserChatSettings, signal?: AbortSignal,
): Promise<Route> {
  const plan = planStories(question, { earlier, today, settings });
  const { topic, namesOverview } = classifyQuestion(question, earlier !== null, settings);
  const searches = plan.kind === "question" || plan.kind === "follow_up";
  // "Who are you?" reads like a request for the front page, so the model is asked about it too.
  const open = plan.kind === "overview" && topic.length === 0 && !namesOverview
    && readDateWords(question).periods.length === 0;
  if (!searches && !open) return { plan, query: null, chat: false };
  const followed = plan.kind === "follow_up" ? earlier : null;
  let model_reply: string | null = null;
  let reasoning: string | null = null;
  let timings: QueryStage["timings"] = null;
  let rewrite: string | null = null;
  let rejected: string | null = null;
  let chat = false;
  if (settings.rewrite.enabled && plan.window) {
    const messages = buildRewriteMessages(
      question, followed && { question: followed.question, title: followed.title }, settings);
    const think = settings.rewrite.think && model.reasoningTokens > 0;
    const maxNewTokens = settings.rewrite.output_tokens + (think ? model.reasoningTokens : 0);
    const reply = await model.reply(messages, { maxNewTokens, think, ...(signal ? { signal } : {}) });
    [model_reply, reasoning, timings] = [reply.answer, reply.reasoning, reply.timings];
    if (saysChat(reply.answer)) {
      // A follow-up points back to the news, and a name or a date is something to look up.
      chat = !followed && !namesSomething(question);
      if (!chat) rejected = "small talk, for a question about the news";
    } else if (searches) {
      const context = followed ? `${followed.question} ${followed.title ?? ""}` : "";
      const accepted = acceptRewrite(reply.answer, question, context, settings);
      [rewrite, rejected] = [accepted.query, accepted.reason];
    }
  }
  const searched = rewrite ? planStories(question, { earlier, today, settings, rewrite }) : plan;
  const standalone = rewrite ?? (followed ? plan.queries.at(-1) ?? question : question);
  return {
    plan: searched, chat,
    query: {
      original: question, model_reply, reasoning, timings, rewrite, rejected, standalone,
      searched: chat ? [] : searched.queries,
    },
  };
}
