/** How does one question become a checked, cited answer: query, retrieve, rerank, reason, respond? */
import { buildMemoryMessages, fitAnswerPrompt, writeStoryText } from "./build-answer-prompt";
import { checkAnswer, type CheckedAnswer, type Embed } from "./check-answer";
import type { QuestionKind } from "./classify-question";
import type { HeadlineCount } from "./count-headline-matches";
import { decideOutcome } from "./decide-outcome";
import type { BrowserChatSettings } from "./declare-chat-config";
import type {
  CandidateTrace, CheckedSentence, Evidence, Outcome, QueryStage, Stage, TurnTrace,
} from "./declare-turn-trace";
import { gatherStories, type DigestReader, type GatheredStory } from "./gather-stories";
import type { ChatMessage, ChatReply, LoadedChatModel, ReplyOptions } from "./load-chat-model";
import type { Judges } from "./load-helper-models";
import type { TimeWindow } from "./parse-time-window";
import { nothingNear, rankCandidates, storyKey } from "./rank-candidates";
import type { RememberedTurn } from "./record-chat-turn";
import { acceptRewrite, buildRewriteMessages } from "./rewrite-query";
import { selectEvidence } from "./select-evidence";
import { planStories, type StoryPlan } from "./select-stories";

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
  /** Stories the model reads. */
  limit: number;
  /** Evidence sentences the model reads. */
  sentences: number;
  /** True when this model may reply that the stories do not cover the question. */
  mayRefuse: boolean;
}

export type StageEvent =
  | { stage: "query"; query: QueryStage }
  | { stage: "retrieve"; candidates: number }
  | { stage: "rerank"; stories: GatheredStory[]; candidates: CandidateTrace[] }
  | { stage: "reason"; evidence: Evidence[] }
  | { stage: "draft" }
  | { stage: "respond"; outcome: Outcome; sentences: CheckedSentence[] };

export interface TurnServices {
  model: AnswerModel;
  embed: Embed;
  /** The reranker and verifier; null when they did not load, and then nothing unchecked is shown. */
  judges: Judges | null;
  reader: DigestReader;
  onStage?: (event: StageEvent) => void;
  onText?: (text: string) => void;
  /** Stops the writing; the words written until then are still checked and cited. */
  signal?: AbortSignal;
}

export interface ChatTurnResult {
  kind: QuestionKind;
  /** Null when the named dates are out of reach. */
  window: TimeWindow | null;
  count: HeadlineCount | null;
  /** The stories the model read, in citation order; a count's newest matches. */
  stories: GatheredStory[];
  /** The rendered prompt; null when no model was asked. */
  prompt: string | null;
  answer: string;
  checked: CheckedAnswer;
  timings: ChatReply["timings"] | null;
  trace: TurnTrace;
}

const replyOptions = (maxNewTokens: number, { onText, signal }: Pick<TurnServices, "onText" | "signal">) =>
  ({ maxNewTokens, ...(onText ? { onText } : {}), ...(signal ? { signal } : {}) }) satisfies ReplyOptions;

/** The most tokens one reply may write: the model file's own limit, else the chat settings'. */
export const outputLimit = (
  ownLimit: number | undefined, settings: BrowserChatSettings, reply: keyof BrowserChatSettings["output_tokens"],
) => ownLimit ?? settings.output_tokens[reply];

const ranksText = (kind: QuestionKind) => kind === "question" || kind === "follow_up";
const unchecked = (refused: boolean): CheckedAnswer => ({ sentences: [], refused, flags: [], cited: [] });

/** The question's search plan, with the model's own query added when the guards accept it. */
async function writeQuery(
  request: TurnRequest, { model, signal }: TurnServices, settings: BrowserChatSettings,
): Promise<{ plan: StoryPlan; query: QueryStage | null }> {
  const { question, earlier, today } = request;
  const plan = planStories(question, { earlier, today, settings });
  if (!ranksText(plan.kind)) return { plan, query: null };
  const followed = plan.kind === "follow_up" ? earlier : null;
  let model_reply: string | null = null;
  let rewrite: string | null = null;
  let rejected: string | null = null;
  if (settings.rewrite.enabled && plan.window) {
    const messages = buildRewriteMessages(
      question, followed && { question: followed.question, title: followed.title }, settings);
    const reply = await model.reply(messages, replyOptions(settings.rewrite.output_tokens, signal ? { signal } : {}));
    model_reply = reply.answer;
    const context = followed ? `${followed.question} ${followed.title ?? ""}` : "";
    const accepted = acceptRewrite(reply.answer, question, context, settings);
    [rewrite, rejected] = [accepted.query, accepted.reason];
  }
  const searched = rewrite ? planStories(question, { earlier, today, settings, rewrite }) : plan;
  const standalone = rewrite ?? (followed ? plan.queries.at(-1) ?? question : question);
  return {
    plan: searched,
    query: { original: question, model_reply, rewrite, rejected, standalone, searched: searched.queries },
  };
}

export async function runChatTurn(
  request: TurnRequest, services: TurnServices, settings: BrowserChatSettings,
): Promise<ChatTurnResult> {
  const { question, today, limit } = request;
  const { model, embed, judges, reader, onStage } = services;
  const stage_ms: TurnTrace["stage_ms"] = {};
  async function timed<T>(stage: Stage, work: () => Promise<T>): Promise<T> {
    const started = performance.now();
    const done = await work();
    stage_ms[stage] = (stage_ms[stage] ?? 0) + Math.round(performance.now() - started);
    return done;
  }

  const { plan: planned, query } = await timed("query", () => writeQuery(request, services, settings));
  if (query) onStage?.({ stage: "query", query });

  // An overview takes the days' leads in order; a question is ranked by the reranker.
  async function findStories(plan: StoryPlan) {
    const gathered = await timed("retrieve", () => gatherStories(
      plan, { limit: ranksText(plan.kind) ? settings.retrieve.candidates : limit, settings }, reader));
    onStage?.({ stage: "retrieve", candidates: gathered.stories.length });
    // A count reads headlines and ranks no text.
    if (gathered.count) return { plan, gathered, ranked: { kept: gathered.stories, followed: 0, logits: null } };
    const ranked = await timed("rerank", () => rankCandidates(
      query?.standalone ?? question, gathered.stories,
      ranksText(plan.kind) && settings.rerank.enabled ? judges : null,
      { keep: limit, charsMax: settings.story_chars_max, cited: plan.cited }));
    return { plan, gathered, ranked };
  }

  let found = await findStories(planned);
  // A month a question names may be when things happened, not when they were reported, so when
  // nothing those days published is near the question, the days up to today are searched too.
  const { window } = planned;
  if (ranksText(planned.kind) && window && window.to < today
    && nothingNear(found.ranked, settings.rerank.nothing_found_logit)) {
    found = await findStories({ ...planned, window: { from: window.from, to: today } });
  }
  const { plan, gathered, ranked } = found;
  const base = {
    kind: plan.kind, window: plan.window, count: gathered.count, prompt: null, answer: "", timings: null,
  };
  const trace = (over: Partial<TurnTrace> & Pick<TurnTrace, "outcome">): TurnTrace => ({
    query, candidates: [], evidence: [], sentences: [], left_out: 0, stage_ms, metrics: null,
    helpers: judges?.models ?? { reranker: null, verifier: null }, ...over,
  });
  if (gathered.count) {
    return { ...base, stories: gathered.stories, answer: gathered.count.sentence,
      checked: unchecked(false), trace: trace({ outcome: "count" }) };
  }

  const kept = new Set(ranked.kept.map(storyKey));
  const candidates = gathered.stories.map((story): CandidateTrace => ({
    date: story.date, item_id: story.item_id, score: story.score,
    rerank: ranked.logits?.get(storyKey(story)) ?? null, kept: kept.has(storyKey(story)),
  }));
  onStage?.({ stage: "rerank", stories: ranked.kept, candidates });
  if (nothingNear(ranked, settings.rerank.nothing_found_logit)) {
    return { ...base, stories: [], checked: unchecked(true), trace: trace({ outcome: "nothing_found", candidates }) };
  }

  const answerTokens = outputLimit(model.maxOutputTokens, settings, "answer");
  const { prompt, stories, reply } = await timed("reason", async () => {
    const evidence = await selectEvidence(ranksText(plan.kind) ? query!.standalone : null, ranked.kept, judges, {
      count: request.sentences, floor: settings.reason.sentence_logit_floor, charsMax: settings.story_chars_max,
    });
    const prompt = await fitAnswerPrompt({
      question, earlier: plan.kind === "follow_up" ? request.earlier?.question ?? null : null,
      kind: plan.kind, stories: ranked.kept, evidence, mayRefuse: request.mayRefuse, today,
    }, settings, messages => model.countTokens(messages), answerTokens);
    onStage?.({ stage: "reason", evidence: prompt.evidence });
    const reply = await model.reply(prompt.messages, replyOptions(answerTokens, services));
    onStage?.({ stage: "draft" });
    return { prompt, stories: ranked.kept.slice(0, prompt.stories), reply };
  });

  const checked = await timed("respond", () => checkAnswer(
    reply.answer,
    stories.map(story => ({
      date: story.date, item_id: story.item_id, title: story.title,
      text: writeStoryText(story, settings.story_chars_max),
    })),
    prompt.evidence, { judges, embed, settings: settings.verify }));
  const { outcome, leftOut } = decideOutcome(checked.sentences);
  onStage?.({ stage: "respond", outcome, sentences: checked.sentences });
  return {
    ...base, stories, prompt: reply.prompt, answer: reply.answer, checked, timings: reply.timings,
    trace: trace({ outcome, candidates, evidence: prompt.evidence, sentences: checked.sentences, left_out: leftOut }),
  };
}

/** What the model says from its own memory, shown apart from the cited answer. */
export function recallFromMemory(
  question: string, options: Pick<TurnServices, "model" | "onText" | "signal"> & { settings: BrowserChatSettings },
): Promise<ChatReply> {
  const { model, settings } = options;
  const limit = outputLimit(model.maxOutputTokens, settings, "memory");
  return model.reply(buildMemoryMessages(question, settings), replyOptions(limit, options));
}
