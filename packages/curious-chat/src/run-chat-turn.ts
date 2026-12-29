/** How does one question become an answer the reader reads as it is written: query, retrieve, rank, write? */
import { fitAnswerPrompt } from "./build-answer-prompt";
import type { QuestionKind } from "./classify-question";
import type { HeadlineCount, StoryRef } from "./count-headline-matches";
import type { AnswerBudget, BrowserChatSettings } from "./declare-chat-config";
import type { CandidateTrace, QueryStage, Stage, TurnTrace } from "./declare-turn-trace";
import { gatherStories, type DigestReader, type GatheredStory } from "./gather-stories";
import type { ChatMessage, ChatReply, LoadedChatModel, ReplyOptions } from "./load-chat-model";
import type { Judges } from "./load-helper-models";
import { orderCitedStories } from "./order-cited-stories";
import type { TimeWindow } from "./parse-time-window";
import { rankCandidates, storyKey } from "./rank-candidates";
import type { RememberedTurn } from "./record-chat-turn";
import { acceptRewrite, buildRewriteMessages } from "./rewrite-query";
import { planStories, type StoryPlan } from "./select-stories";
import { showAnswer } from "./show-answer";

/** The model a turn writes with: a `LoadedChatModel`, or a worker that holds one. */
export interface AnswerModel {
  reply: LoadedChatModel["reply"];
  countTokens(messages: ChatMessage[]): number | Promise<number>;
  maxOutputTokens: LoadedChatModel["maxOutputTokens"];
}

export interface TurnRequest {
  question: string;
  /** The previous turn, which a follow-up points back to. */
  earlier: RememberedTurn | null;
  /** Today's UTC day, as YYYY-MM-DD. */
  today: string;
  /** What this answer may read and write. */
  budget: AnswerBudget;
}

export type StageEvent =
  | { stage: "query"; query: QueryStage }
  | { stage: "retrieve"; candidates: number }
  | { stage: "rerank"; stories: GatheredStory[]; candidates: CandidateTrace[] };

export interface TurnServices {
  model: AnswerModel;
  /** Ranks the candidate stories; null when the helper models did not load. */
  judges: Judges | null;
  reader: DigestReader;
  onStage?: (event: StageEvent) => void;
  /** The answer so far, as the reader sees it. */
  onText?: (shown: string) => void;
  /** Stops the writing; the words written until then are still shown and cited. */
  signal?: AbortSignal;
}

export interface ChatTurnResult {
  kind: QuestionKind;
  /** Null when the named dates are out of reach. */
  window: TimeWindow | null;
  count: HeadlineCount | null;
  /** The stories the model read, in prompt order; a count's newest matches. */
  stories: GatheredStory[];
  /** True when no story scored as answering the question. */
  weak: boolean;
  /** The rendered prompt; null when no model was asked. */
  prompt: string | null;
  /** The model's words, or a count's sentence. */
  answer: string;
  /** What the reader sees of the answer. */
  shown: string;
  /** The stories the shown answer cites, in the order first cited. */
  cited: StoryRef[];
  timings: ChatReply["timings"] | null;
  trace: TurnTrace;
}

const replyOptions = (maxNewTokens: number, { onText, signal }: Pick<ReplyOptions, "onText" | "signal">) =>
  ({ maxNewTokens, ...(onText ? { onText } : {}), ...(signal ? { signal } : {}) }) satisfies ReplyOptions;

/** The most tokens one answer may write: the model file's own limit, else the device's. */
export const outputLimit = (ownLimit: number | undefined, budget: AnswerBudget) => ownLimit ?? budget.answer_tokens;

const ranksText = (kind: QuestionKind) => kind === "question" || kind === "follow_up";

/** The question's search plan, with the model's own query added when the guards accept it. */
async function writeQuery(
  request: TurnRequest, { model, signal }: TurnServices, settings: BrowserChatSettings,
): Promise<{ plan: StoryPlan; query: QueryStage | null }> {
  const { question, earlier, today } = request;
  const plan = planStories(question, { earlier, today, settings });
  if (!ranksText(plan.kind)) return { plan, query: null };
  const followed = plan.kind === "follow_up" ? earlier : null;
  let model_reply: string | null = null;
  let timings: QueryStage["timings"] = null;
  let rewrite: string | null = null;
  let rejected: string | null = null;
  if (settings.rewrite.enabled && plan.window) {
    const messages = buildRewriteMessages(
      question, followed && { question: followed.question, title: followed.title }, settings);
    const reply = await model.reply(messages, replyOptions(settings.rewrite.output_tokens, signal ? { signal } : {}));
    model_reply = reply.answer;
    timings = reply.timings;
    const context = followed ? `${followed.question} ${followed.title ?? ""}` : "";
    const accepted = acceptRewrite(reply.answer, question, context, settings);
    [rewrite, rejected] = [accepted.query, accepted.reason];
  }
  const searched = rewrite ? planStories(question, { earlier, today, settings, rewrite }) : plan;
  const standalone = rewrite ?? (followed ? plan.queries.at(-1) ?? question : question);
  return {
    plan: searched,
    query: { original: question, model_reply, timings, rewrite, rejected, standalone, searched: searched.queries },
  };
}

export async function runChatTurn(
  request: TurnRequest, services: TurnServices, settings: BrowserChatSettings,
): Promise<ChatTurnResult> {
  const { question, today, budget } = request;
  const { model, judges, reader, onStage, onText, signal } = services;
  const stage_ms: TurnTrace["stage_ms"] = {};
  async function timed<T>(stage: Stage, work: () => Promise<T>): Promise<T> {
    const started = performance.now();
    const done = await work();
    stage_ms[stage] = Math.round(performance.now() - started);
    return done;
  }

  const { plan, query } = await timed("query", () => writeQuery(request, services, settings));
  if (query) onStage?.({ stage: "query", query });
  const gathered = await timed("retrieve", () => gatherStories(
    plan, { limit: ranksText(plan.kind) ? settings.retrieve.candidates : budget.stories, settings }, reader));
  onStage?.({ stage: "retrieve", candidates: gathered.stories.length });
  const base = {
    kind: plan.kind, window: plan.window, count: gathered.count, weak: false, prompt: null, answer: "", shown: "",
    cited: [], timings: null,
  };
  const trace = (over: Partial<TurnTrace> & Pick<TurnTrace, "outcome">): TurnTrace => ({
    query, candidates: [], evidence: [], sentences: [], left_out: 0, stage_ms, metrics: null,
    helpers: judges?.models ?? { reranker: null, verifier: null }, ...over,
  });
  if (gathered.count) {
    const { sentence } = gathered.count;
    return { ...base, stories: gathered.stories, answer: sentence, shown: sentence, trace: trace({ outcome: "count" }) };
  }

  // An overview takes the days' leads in order; a question is ranked by the reranker.
  const ranked = await timed("rerank", () => rankCandidates(
    query?.standalone ?? question, gathered.stories,
    ranksText(plan.kind) && settings.rerank.enabled ? judges : null,
    {
      keep: budget.stories, charsMax: budget.story_chars, cited: plan.cited,
      floor: settings.rerank.keep_logit, weakKeep: settings.rerank.weak_stories,
    }));
  const kept = new Set(ranked.kept.map(storyKey));
  const candidates = gathered.stories.map((story): CandidateTrace => ({
    date: story.date, item_id: story.item_id, score: story.score,
    rerank: ranked.logits?.get(storyKey(story)) ?? null, kept: kept.has(storyKey(story)),
  }));
  onStage?.({ stage: "rerank", stories: ranked.kept, candidates });
  if (ranked.kept.length === 0) {
    return { ...base, stories: [], trace: trace({ outcome: "nothing_found", candidates }) };
  }

  const answerTokens = outputLimit(model.maxOutputTokens, budget);
  const { stories, reply } = await timed("reason", async () => {
    const prompt = await fitAnswerPrompt({
      question, earlier: plan.kind === "follow_up" ? request.earlier?.question ?? null : null,
      kind: plan.kind, stories: ranked.kept, weak: ranked.weak, today,
    }, settings, budget, messages => model.countTokens(messages), answerTokens);
    const stories = ranked.kept.slice(0, prompt.stories);
    const showSoFar = onText && ((text: string) => onText(showAnswer(text, stories.length, false)));
    const reply = await model.reply(prompt.messages, replyOptions(answerTokens, {
      ...(showSoFar ? { onText: showSoFar } : {}), ...(signal ? { signal } : {}),
    }));
    return { stories, reply };
  });

  const shown = showAnswer(reply.answer, stories.length);
  const cited = orderCitedStories(shown).map(number => {
    const { date, item_id } = stories[number - 1]!;
    return { date, item_id };
  });
  return {
    ...base, stories, weak: ranked.weak, prompt: reply.prompt, answer: reply.answer, shown, cited,
    timings: reply.timings, trace: trace({ outcome: "answered", candidates }),
  };
}
