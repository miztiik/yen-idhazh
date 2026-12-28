/** Read both orders of one pair through server-managed bounded-reasoning chat. */
import { z } from "zod";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import type { GenerateModelCompletionRequest, GenerateModelCompletionResponse } from "@idhazh/llama-serving/contracts";
import { readChatVerdict, verdictJsonSchema } from "./read-chat-verdict";
import type { SimilarityConfig } from "./read-similarity-config";
import {
  similarityBoundedReading,
  similarityReadingStamp,
  similarityUserTurn,
} from "./derive-similarity-reading";

const Count = z.int().nonnegative();
export const CONFLICTING_CHAT_CONTROLS = new Set([
  "grammar", "grammar_triggers", "response_format", "json_schema", "logprobs", "top_logprobs", "max_completion_tokens", "n_cmpl",
  "response_fields", "reasoning_control", "reasoning_budget_tokens", "reasoning_budget_start_tag",
  "reasoning_budget_end_tag", "reasoning_budget_end_tags", "reasoning_budget_message",
  "logit_bias", "ignore_eos", "samplers", "n_predict", "prompt", "messages", "chat_template_kwargs",
  "grammar_lazy", "n_probs", "post_sampling_probs", "preserved_tokens", "return_tokens",
]);

export class ChatDeadline extends Error {
  constructor(readonly inFlight = false) { super("Similarity reached its admitted deadline"); }
}
export class ChatTimeout extends Error {}
export type Meter = { calls: number; tokensIn: number; tokensOut: number; seconds: number; longest: number; usage: boolean };
export const meter = (): Meter => ({ calls: 0, tokensIn: 0, tokensOut: 0, seconds: 0, longest: 0, usage: true });
export class IncompletePair extends Error {
  constructor(readonly cost: Meter, readonly deadline: boolean, readonly timedOut: boolean) {
    super("Similarity pair did not finish");
  }
}
const Usage = z.object({ prompt_tokens: Count, completion_tokens: Count });

export function similarityChatRequest(config: SimilarityConfig, left: string, right: string) {
  const { judge, model, system } = config;
  const envelope = similarityBoundedReading(model, judge.reasoning.budget_tokens, judge.explanation);
  const { max_tokens: _max, ...sampling } = model.sampling;
  const controls = {
    model: model.id, max_tokens: envelope.limit, n: 1, stream: false as const,
    cache_prompt: !Object.hasOwn({ ...model.server, ...judge.server_overrides }, "--no-cache-prompt"),
    response_format: { type: "json_schema" as const, json_schema: {
      name: "similarity_verdict", strict: true, schema: verdictJsonSchema(judge.explanation),
    } }, stop: [],
    ...buildReasoningRequestFields({
      chatTemplateKwargs: model.chat_template_kwargs,
      thinking: true,
      budgetTokens: envelope.budget,
    }),
    messages: [
      { role: "system" as const, content: system },
      { role: "user" as const, content: similarityUserTurn(left, right) },
    ],
  };
  if (Object.keys(sampling).some(key => key in controls || CONFLICTING_CHAT_CONTROLS.has(key))) {
    throw new Error("The similarity sampler overrides a chat judge control");
  }
  return { ...sampling, temperature: judge.judge_temperature, ...controls } satisfies GenerateModelCompletionRequest;
}

export type SimilarityChatTransport = (
  request: ReturnType<typeof similarityChatRequest>, signal?: AbortSignal,
) => Promise<GenerateModelCompletionResponse>;

/** One request at a time within the admitted deadline, timed and counted from the reply. */
export function createBoundedChat<Request>(input: {
  deadline: number; signal: AbortSignal; timeoutMs: number;
  transport: (request: Request, signal?: AbortSignal) => Promise<GenerateModelCompletionResponse>;
}) {
  const { deadline, signal, timeoutMs, transport } = input;
  const checkTime = () => {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new ChatDeadline();
  };
  async function send(body: Request) {
    checkTime();
    const left = deadline - performance.now();
    const limit = AbortSignal.timeout(Math.max(1, Math.floor(Math.min(timeoutMs, left))));
    try {
      return await transport(body, AbortSignal.any([signal, limit]));
    } catch (error) {
      signal.throwIfAborted();
      if (limit.aborted) throw (left <= timeoutMs ? new ChatDeadline(true) : new ChatTimeout());
      if (error instanceof ServingApiError && error.code === "MODEL_TIMED_OUT") throw new ChatTimeout();
      throw error;
    }
  }
  /** Adds the call's time and the server's token counts to `spent`, whether or not it succeeds. */
  async function ask(body: Request, spent: Meter) {
    checkTime();
    const started = performance.now();
    spent.calls++;
    try {
      const reply = await send(body);
      const usage = Usage.safeParse(reply.usage);
      const sent = usage.success ? usage.data.prompt_tokens : 0;
      spent.tokensIn += sent;
      spent.tokensOut += usage.success ? usage.data.completion_tokens : 0;
      spent.usage &&= usage.success;
      return { reply, sent };
    } finally {
      const call = (performance.now() - started) / 1000;
      spent.seconds += call;
      spent.longest = Math.max(spent.longest, call);
    }
  }
  /** Turns a deadline or a timeout mid-question into what it cost so far. */
  async function finish<Result>(spent: Meter, work: () => Promise<Result>): Promise<Result> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ChatDeadline || error instanceof ChatTimeout) {
        throw new IncompletePair(spent, error instanceof ChatDeadline,
          error instanceof ChatTimeout || error.inFlight);
      }
      throw error;
    }
  }
  return { checkTime, ask, finish };
}

export function chatPairReader(
  config: SimilarityConfig, deadline: number, signal: AbortSignal, transport: SimilarityChatTransport,
) {
  const { judge, model, system } = config;
  const envelope = similarityBoundedReading(model, judge.reasoning.budget_tokens, judge.explanation);
  const stamp = {
    ...similarityReadingStamp(system, model.id, judge.judge_temperature, envelope.grammar, judge.explanation), thinking_spans: 1,
  };
  const completionTimeoutMs = (judge.request_timeout_minutes ?? model.request_timeout_minutes) * 60_000;
  const chat = createBoundedChat({ deadline, signal, timeoutMs: completionTimeoutMs, transport });
  async function readPair(left: string, right: string) {
    const spent = meter();
    async function readOrder(a: string, b: string) {
      const { reply, sent } = await chat.ask(similarityChatRequest(config, a, b), spent);
      return { ...readChatVerdict(reply, judge.explanation), sent };
    }
    return chat.finish(spent, async () => {
      const forward = await readOrder(left, right);
      const swapped = await readOrder(right, left);
      return { forward, swapped, spent };
    });
  }
  return { checkTime: chat.checkTime, readPair, stamp };
}
