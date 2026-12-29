/** What does the reader want to know, and is it something to search the stories for? */
import type { BrowserChatSettings } from "./declare-chat-config";
import type { QueryStage } from "./declare-turn-trace";
import type { LoadedChatModel } from "./load-chat-model";
import type { RememberedTurn } from "./record-chat-turn";
import { acceptRewrite, buildRewriteMessages } from "./rewrite-query";
import { planStories, type StoryPlan } from "./select-stories";

/** What the query prompt asks the model to reply when the reader is only chatting. */
const CHAT_REPLY = "CHAT";

export interface Route {
  /** How the stories are searched; unused for plain small talk. */
  plan: StoryPlan;
  /** Null when no model was asked. */
  query: QueryStage | null;
  /**
   * "plain": small talk by the listed phrases. "if_unanswered": the model called it small talk, which
   * holds only when no story answers it, so a news question is never chatted away.
   */
  chat: "plain" | "if_unanswered" | null;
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

export async function routeQuestion(
  { question, earlier, today }: RouteRequest, model: QueryModel, settings: BrowserChatSettings, signal?: AbortSignal,
): Promise<Route> {
  const plan = planStories(question, { earlier, today, settings });
  if (plan.kind === "chat") return { plan, query: null, chat: "plain" };
  if (plan.kind !== "question" && plan.kind !== "follow_up") return { plan, query: null, chat: null };
  const followed = plan.kind === "follow_up" ? earlier : null;
  let model_reply: string | null = null;
  let reasoning: string | null = null;
  let timings: QueryStage["timings"] = null;
  let rewrite: string | null = null;
  let rejected: string | null = null;
  let chat: Route["chat"] = null;
  if (settings.rewrite.enabled && plan.window) {
    const messages = buildRewriteMessages(
      question, followed && { question: followed.question, title: followed.title }, settings);
    const think = settings.rewrite.think && model.reasoningTokens > 0;
    const maxNewTokens = settings.rewrite.output_tokens + (think ? model.reasoningTokens : 0);
    const reply = await model.reply(messages, { maxNewTokens, think, ...(signal ? { signal } : {}) });
    [model_reply, reasoning, timings] = [reply.answer, reply.reasoning, reply.timings];
    if (saysChat(reply.answer)) {
      // A follow-up points back to the news.
      if (followed) rejected = "small talk, for a follow-up";
      else chat = "if_unanswered";
    } else {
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
      original: question, model_reply, reasoning, timings, rewrite, rejected, standalone, searched: searched.queries,
    },
  };
}
