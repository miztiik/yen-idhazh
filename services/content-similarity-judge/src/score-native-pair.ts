/** Read both orders of one pair with the admitted bounded-thought native decoder. */
import { z } from "zod";
import { assertNoAmbientProxy } from "@idhazh/model-guardrails/model-runtime";
import { deriveCouncilJudgePrompt } from "@idhazh/model-guardrails/native-template";
import { untrustedBlock } from "@idhazh/model-guardrails/sanitize";
import { measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { ALTERNATIVES, boundedEnvelope, openings, readNativeVerdict, REPLIES } from "./read-native-verdict";
import type { SimilarityConfig } from "./read-similarity-config";

const POLICY_VERSION = "2026-11-30";
const NATIVE_RESPONSE_BYTES = 1_048_576;
const REASK = "Do these two report on the exact same event? Answer YES, NO or UNCLEAR.";
const userTurn = (left: string, right: string) =>
  `First:\n${untrustedBlock(left)}\n\nSecond:\n${untrustedBlock(right)}\n\n${REASK}`;
const Tokenized = z.object({ tokens: z.array(z.object({ id: z.int().nonnegative(), piece: z.string() })).min(1) });
const ObjectReply = z.record(z.string(), z.unknown());
const Count = z.int().nonnegative();
const ConflictingControls = new Set([
  "grammar_triggers", "response_format", "json_schema", "logprobs", "max_completion_tokens", "n_cmpl",
  "response_fields", "reasoning_control", "reasoning_budget_tokens", "reasoning_budget_start_tag",
  "reasoning_budget_end_tag", "reasoning_budget_end_tags", "reasoning_budget_message",
  "logit_bias", "ignore_eos", "samplers",
]);
const sha = (text: string) => measureBytes(Buffer.from(text)).sha256;

export class NativeDeadline extends Error {
  constructor(readonly inFlight = false) { super("Similarity reached its admitted deadline"); }
}
class NativeTimeout extends Error {}
export type Meter = { calls: number; tokensIn: number; tokensOut: number; seconds: number; longest: number; usage: boolean };
export const meter = (): Meter => ({ calls: 0, tokensIn: 0, tokensOut: 0, seconds: 0, longest: 0, usage: true });
export class IncompletePair extends Error {
  constructor(readonly cost: Meter, readonly deadline: boolean, readonly timedOut: boolean) {
    super("Similarity pair did not finish");
  }
}

export function nativePairReader(config: SimilarityConfig, deadline: number, signal: AbortSignal) {
  const { judge, model, system, origin } = config;
  const { end_token_ids: end, max_reasoning_tokens: budget } = judge.bounded_thinking;
  if (model.thinking_close === null || model.reasoning_delimiters === null || model.thinking_kwarg === null) {
    throw new Error("Similarity requires the selected thinking preset and closing tokens");
  }
  const [open, close] = model.reasoning_delimiters;
  const closer = model.thinking_close.indexOf(close);
  const framing = model.thinking_close.slice(closer + close.length);
  if (closer < 0 || model.thinking_close.slice(0, closer).trim() || framing.trim()
    || /[^\x00-\x7f]/.test(framing) || Boolean(framing) !== (end.length > 1)) {
    throw new Error("Similarity closing frame does not match the selected decoder");
  }
  const envelope = boundedEnvelope(budget, end, close + framing);
  const stamp = {
    judge_model: model.id, judge_temperature: judge.judge_temperature, thinking_spans: 1,
    prompt_digest: sha(`${system}\n${userTurn("", "")}`), grammar_digest: sha(envelope.grammar),
    judge_policy_version: POLICY_VERSION,
  };
  const { max_tokens: _max, ...sampling } = model.sampling;
  const controls = {
    model: model.id, n_predict: envelope.limit, n: 1, n_probs: ALTERNATIVES, post_sampling_probs: false,
    stream: false, cache_prompt: !Object.hasOwn({ ...model.server, ...judge.server_overrides }, "--no-cache-prompt"),
    grammar: envelope.grammar, grammar_lazy: false, stop: [], preserved_tokens: [close], return_tokens: true,
  };
  if (Object.keys(sampling).some(key => key === "prompt" || key in controls || ConflictingControls.has(key))) {
    throw new Error("The similarity sampler overrides a native judge control");
  }
  const presetTimeoutMs = model.request_timeout_minutes * 60_000;
  const completionTimeoutMs = (judge.request_timeout_minutes ?? model.request_timeout_minutes) * 60_000;
  const checkTime = () => {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new NativeDeadline();
  };
  async function send(path: "/tokenize" | "/apply-template" | "/completions", body: object, timeout: number) {
    checkTime();
    assertNoAmbientProxy();
    const left = deadline - performance.now();
    const limit = AbortSignal.timeout(Math.max(1, Math.floor(Math.min(timeout, left))));
    try {
      const response = await fetch(`${origin}${path}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        redirect: "error", timeout: false, signal: AbortSignal.any([signal, limit]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Native Similarity operation failed");
      }
      return ObjectReply.parse(await readOwnedResponse(response, NATIVE_RESPONSE_BYTES));
    } catch (error) {
      signal.throwIfAborted();
      if (limit.aborted) throw (left <= timeout ? new NativeDeadline(true) : new NativeTimeout());
      throw error;
    }
  }
  let render: Awaited<ReturnType<typeof deriveCouncilJudgePrompt>> | undefined;
  async function prove() {
    const known = new Set<string>();
    const tokenize = async (content: string, special = false) => Tokenized.parse(await send("/tokenize", {
      content, add_special: false, ...(special ? { parse_special: true } : {}), with_pieces: true,
    }, presetTimeoutMs)).tokens;
    for (const spelling of REPLIES) {
      const [first] = await tokenize(spelling);
      const words = openings(first!.piece);
      if (words.length === 1) known.add(words[0]!);
    }
    if (known.size !== REPLIES.length / 2) throw new Error("Native tokenizer cannot distinguish the verdict openings");
    const candidate = await deriveCouncilJudgePrompt({
      render: body => send("/apply-template", body, presetTimeoutMs),
      templateKwargs: model.chat_template_kwargs, thinkingKey: model.thinking_kwarg, thinks: true,
    });
    const probe = candidate("", "");
    const openAt = probe.indexOf(open);
    if (openAt < 0 || openAt !== probe.lastIndexOf(open) || probe.slice(openAt + open.length).trim()) {
      throw new Error("Selected native template does not open bounded thought");
    }
    for (const [text, ids] of [[close, end.slice(0, 1)], [envelope.closingText, end]] as const) {
      const tokens = await tokenize(text, true);
      if (tokens.length !== ids.length || tokens.some(({ id }, index) => id !== ids[index])
        || tokens.map(token => token.piece).join("") !== text) throw new Error("Native tokenizer changed closing token IDs");
    }
    render = candidate;
  }

  async function readPair(left: string, right: string) {
    if (!render) throw new Error("Similarity decoder was not proved");
    const renderPrompt = render;
    const spent = meter();
    async function readOrder(a: string, b: string) {
      checkTime();
      const prompt = renderPrompt(system, userTurn(a, b));
      const started = performance.now();
      spent.calls++;
      try {
        const reply = await send("/completions", {
          ...sampling, temperature: judge.judge_temperature, ...controls, prompt,
        }, completionTimeoutMs);
        const sent = Count.safeParse(reply.tokens_evaluated);
        const made = Count.safeParse(reply.tokens_predicted);
        spent.tokensIn += sent.data ?? 0;
        spent.tokensOut += made.data ?? 0;
        spent.usage &&= sent.success && made.success;
        return { ...readNativeVerdict(reply, envelope), sent: sent.data ?? 0 };
      } finally {
        const call = (performance.now() - started) / 1000;
        spent.seconds += call;
        spent.longest = Math.max(spent.longest, call);
      }
    }
    try {
      const forward = await readOrder(left, right);
      const swapped = await readOrder(right, left);
      return { forward, swapped, spent };
    } catch (error) {
      if (error instanceof NativeDeadline || error instanceof NativeTimeout) {
        throw new IncompletePair(spent, error instanceof NativeDeadline,
          error instanceof NativeTimeout || error.inFlight);
      }
      throw error;
    }
  }
  return { checkTime, prove, readPair, stamp };
}
