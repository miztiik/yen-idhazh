/** How does one question become an answer the reader reads as it is written: route, retrieve, rank, write? */
import { buildChatMessages, fitAnswerPrompt, summaryOf } from "./build-answer-prompt";
import type { QuestionKind } from "./classify-question";
import { citeSentences } from "./cite-sentences";
import type { HeadlineCount, StoryRef } from "./count-headline-matches";
import type { AnswerBudget, BrowserChatSettings } from "./declare-chat-config";
import type { CandidateTrace, QueryStage, Stage, TurnTrace } from "./declare-turn-trace";
import { gatherStories, type DigestReader, type GatheredStory } from "./gather-stories";
import type { ChatMessage, ChatReply, LoadedChatModel, ReplyOptions } from "./load-chat-model";
import type { Judges } from "./load-helper-models";
import { smallTalkReply } from "./match-small-talk";
import { orderCitedStories } from "./order-cited-stories";
import type { TimeWindow } from "./parse-time-window";
import { rankCandidates, storyKey } from "./rank-candidates";
import type { RememberedTurn } from "./record-chat-turn";
import { routeQuestion } from "./route-question";
import { showAnswer } from "./show-answer";
import { summariseRanking, type Ranking } from "./summarise-ranking";

/** The model a turn writes with: a `LoadedChatModel`, or a worker that holds one. */
export interface AnswerModel {
  reply: LoadedChatModel["reply"];
  countTokens(messages: ChatMessage[]): number | Promise<number>;
  reasoningTokens: LoadedChatModel["reasoningTokens"];
}

export interface TurnRequest {
  question: string;
  /** The previous turn, which a follow-up points back to. */
  earlier: RememberedTurn | null;
  /** True when the question was suggested under the last answer, so it follows it whatever its words. */
  followUp?: boolean;
  /** Today's UTC day, as YYYY-MM-DD. */
  today: string;
  /** What this answer may read and write. */
  budget: AnswerBudget;
}

export type StageEvent =
  | { stage: "query"; query: QueryStage }
  | {
    stage: "retrieve"; candidates: number; newest_day: string | null; window: TimeWindow | null;
    background: TimeWindow | null;
  }
  | { stage: "rerank"; stories: GatheredStory[]; candidates: CandidateTrace[]; ranking: Ranking | null }
  /** What the model is sent, before it writes. */
  | { stage: "reason"; messages: ChatMessage[] };
export type ModelCall = "query" | "answer";

export interface TurnServices {
  model: AnswerModel;
  /** Ranks the candidate stories; null when the helper models did not load. */
  judges: Judges | null;
  reader: DigestReader;
  onStage?: (event: StageEvent) => void;
  /** The answer so far, as the reader sees it. */
  onText?: (shown: string) => void;
  /** What the model is writing, its reasoning beside it: first the plan, then the answer. */
  onWriting?: (call: ModelCall, reply: string, reasoning: string | null) => void;
  /** Stops the writing; the words written until then are still shown and cited. */
  signal?: AbortSignal;
}

export interface ChatTurnResult {
  kind: QuestionKind;
  /** Null when the named dates are out of reach. */
  window: TimeWindow | null;
  /** The newest published day, read because today has nothing yet; else null. */
  newest_day: string | null;
  count: HeadlineCount | null;
  /** The stories the model read, in prompt order; a count's newest matches; a decline's closest. */
  stories: GatheredStory[];
  /** True when no story scored as answering the question. */
  weak: boolean;
  /** The rendered prompt; null when no model was asked. */
  prompt: string | null;
  /** The model's words, or a sentence code wrote. */
  answer: string;
  /** What the model reasoned before answering; null when it did not reason. */
  reasoning: string | null;
  /** True when the answer used every token it might, so it ends mid-way. */
  cut_off: boolean;
  /** What the reader sees of the answer. */
  shown: string;
  /** The stories the shown answer cites, in the order first cited. */
  cited: StoryRef[];
  timings: ChatReply["timings"] | null;
  trace: TurnTrace;
}

const replyOptions = (
  maxNewTokens: number, { think, prefill, onText, signal }: Pick<ReplyOptions, "think" | "prefill" | "onText" | "signal">,
) =>
  ({
    maxNewTokens, ...(think ? { think } : {}), ...(prefill ? { prefill } : {}), ...(onText ? { onText } : {}),
    ...(signal ? { signal } : {}),
  }) satisfies ReplyOptions;

/** The most tokens one answer may write: the device's answer limit, and room to reason before it. */
export const answerLimit = (budget: AnswerBudget, reasoningTokens: number) => budget.answer_tokens + reasoningTokens;

const ranksText = (kind: QuestionKind) => kind === "question" || kind === "follow_up";

export async function runChatTurn(
  request: TurnRequest, services: TurnServices, settings: BrowserChatSettings,
): Promise<ChatTurnResult> {
  const { question, today, budget } = request;
  const { model, judges, reader, onStage, onText, onWriting, signal } = services;
  const stage_ms: TurnTrace["stage_ms"] = {};
  async function timed<T>(stage: Stage, work: () => Promise<T>): Promise<T> {
    const started = performance.now();
    try {
      return await work();
    } finally {
      stage_ms[stage] = Math.round(performance.now() - started);
    }
  }

  const { plan, query, chat, type, searches } = await timed("query", () => routeQuestion(request, model, settings, {
    ...(signal ? { signal } : {}),
    ...(onWriting ? { onText: (reply: string, reasoning: string | null) => onWriting("query", reply, reasoning) } : {}),
  }));
  if (query) onStage?.({ stage: "query", query });
  let retrieval: TurnTrace["retrieval"] = null;
  const trace = (over: Partial<TurnTrace> & Pick<TurnTrace, "outcome">): TurnTrace => ({
    query, candidates: [], evidence: [], first_try: null, sentences: [], left_out: 0, stage_ms, metrics: null,
    follow_ups: null,
    retrieval, check_ms: null, queued_ms: null, helpers_ms: null, hidden_ms: null,
    helpers: { ...(judges?.models ?? { reranker: null, verifier: null }), threads: judges?.threads ?? null }, ...over,
  });
  const unread = {
    kind: plan.kind, window: null, newest_day: null, count: null, stories: [], weak: false, prompt: null, answer: "",
    reasoning: null, cut_off: false, shown: "", cited: [], timings: null,
  };
  const showSoFar = (stories: number) =>
    onText && ((text: string) => onText(showAnswer(text, stories, {
      complete: false, question, bold: settings.emphasis,
    })));
  /** Small talk the model judged and no story answers: it replies without stories. */
  const talk = async (candidates: CandidateTrace[]): Promise<ChatTurnResult> => {
    const written = showSoFar(0);
    const reply = await timed("reason", () => model.reply(buildChatMessages(question, settings), replyOptions(
      budget.answer_tokens, { ...(written ? { onText: written } : {}), ...(signal ? { signal } : {}) })));
    return {
      ...unread, kind: "chat", prompt: reply.prompt, answer: reply.answer, shown: showAnswer(reply.answer, 0),
      cut_off: !signal?.aborted && (reply.timings.decode_tokens ?? 0) >= budget.answer_tokens,
      timings: reply.timings, trace: trace({ outcome: "answered", candidates }),
    };
  };

  /** A stop given before the answer is written ends the turn with no answer. */
  const stopped = (): ChatTurnResult => ({ ...unread, trace: trace({ outcome: "stopped" }) });

  if (chat === "plain") {
    const sentence = smallTalkReply(question, settings.small_talk)!.replaceAll("{name}", settings.name);
    return { ...unread, kind: "chat", answer: sentence, shown: sentence, trace: trace({ outcome: "answered" }) };
  }
  if (signal?.aborted) return stopped();

  const gathered = await timed("retrieve", () => gatherStories(
    plan, {
      limit: ranksText(plan.kind) ? settings.retrieve.candidates : budget.stories,
      // Older stories give background, unless the question names its own days.
      older: ranksText(plan.kind) && !plan.dated ? settings.retrieve.background_candidates : 0,
      today, settings,
    }, reader));
  retrieval = gathered.timings;
  if (signal?.aborted) return stopped();
  onStage?.({
    stage: "retrieve", candidates: gathered.stories.length, newest_day: gathered.newest_day, window: gathered.window,
    background: gathered.background,
  });
  const base = { ...unread, window: gathered.window, newest_day: gathered.newest_day, count: gathered.count };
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
      floor: settings.rerank.keep_logit, margin: settings.rerank.keep_margin, weakKeep: settings.rerank.weak_stories,
      lambda: settings.rerank.mmr_lambda, stop: new Set(settings.stop_words),
      search: {
        queries: searches, keep: settings.rerank.search_keep_logit, discount: settings.rerank.search_discount,
        veto: settings.rerank.search_veto_logit, share: settings.rerank.search_share,
      },
      older: { before: gathered.window?.from ?? null, share: settings.rerank.older_share },
      ...(signal ? { signal } : {}),
    })).catch((error: unknown) => {
      if (error !== signal?.reason) throw error;
      return null;
    });
  if (!ranked || signal?.aborted) return stopped();
  const kept = new Set(ranked.kept.map(storyKey));
  const candidates = gathered.stories.map((story): CandidateTrace => ({
    date: story.date, item_id: story.item_id, score: story.score,
    rerank: ranked.logits?.get(storyKey(story)) ?? null,
    search_rerank: ranked.searchLogits?.get(storyKey(story)) ?? null, kept: kept.has(storyKey(story)),
  }));
  if (chat === "if_unanswered" && (ranked.weak || ranked.kept.length === 0)) return talk(candidates);
  // An overview takes the days' leads in order, so there is no ranking to show.
  const ranking = ranksText(plan.kind)
    ? summariseRanking(gathered.stories, ranked.kept, candidates, {
      windowFrom: gathered.window?.from ?? null, listed: settings.trace.passed_over,
    })
    : null;
  onStage?.({ stage: "rerank", stories: ranked.kept, candidates, ranking });
  if (ranked.kept.length === 0) {
    return { ...base, stories: [], trace: trace({ outcome: "nothing_found", candidates }) };
  }
  // Small models answer even when no story does, so the chat says it does not know itself.
  if (ranked.weak) {
    const sentence = settings.weak_reply;
    return {
      ...base, stories: ranked.kept, weak: true, answer: sentence, shown: sentence,
      trace: trace({ outcome: "declined", candidates }),
    };
  }

  const reasoningTokens = settings.think ? model.reasoningTokens : 0;
  const { stories, reply, limit, first_try } = await timed("reason", async () => {
    const roomFor = answerLimit(budget, reasoningTokens);
    const prompt = await fitAnswerPrompt({
      question, earlier: plan.kind === "follow_up" ? request.earlier?.question ?? null : null,
      kind: plan.kind, stories: ranked.kept, today, type,
    }, settings, budget, messages => model.countTokens(messages), roomFor);
    const stories = ranked.kept.slice(0, prompt.stories);
    onStage?.({ stage: "reason", messages: prompt.messages });
    const written = showSoFar(stories.length);
    const ask = (think: boolean, tokens: number, reasoned: string | null, prefill = "") =>
      model.reply(prompt.messages, replyOptions(tokens, {
        think, prefill, ...(signal ? { signal } : {}),
        onText: (text, reasoning) => {
          written?.(text);
          onWriting?.("answer", text, reasoned ?? reasoning);
        },
      }));
    const think = reasoningTokens > 0;
    const reply = await ask(think, roomFor, null);
    if (signal?.aborted || showAnswer(reply.answer, stories.length)) {
      return { stories, reply, limit: roomFor, first_try: null };
    }
    // A model that ran out of room while reasoning, or wrote nothing, is asked again with its answer started.
    const { reply_start } = settings.prompts;
    const again = await ask(false, budget.answer_tokens, reply.reasoning, reply_start);
    const wrote = showAnswer(again.answer.replace(reply_start, ""), stories.length);
    return {
      stories, reply: { ...again, answer: wrote ? again.answer : "", reasoning: reply.reasoning },
      limit: budget.answer_tokens, first_try: { answer: reply.answer, timings: reply.timings },
    };
  });

  // Small models often number the wrong story, so each sentence cites the story its words come from.
  const shown = citeSentences(showAnswer(reply.answer, stories.length, { question, bold: settings.emphasis }),
    stories.map(story => `${story.title}\n${summaryOf(story, budget.story_chars)}`),
    new Set(settings.stop_words), settings.cite);
  const cited = orderCitedStories(shown).map(number => {
    const { date, item_id } = stories[number - 1]!;
    return { date, item_id };
  });
  return {
    ...base, stories, prompt: reply.prompt, answer: reply.answer, reasoning: reply.reasoning,
    cut_off: !signal?.aborted && (reply.timings.decode_tokens ?? 0) >= limit, shown, cited,
    timings: reply.timings, trace: trace({ outcome: "answered", candidates, first_try }),
  };
}
