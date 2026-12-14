/** Read both orders of one pair through server-managed bounded-reasoning chat. */
import {
  buildVerifiedStoryEventDecision,
  STORY_DIFFERENT_REASON_CODES,
  type StoryDecisionStratum,
  type StoryEventDecision,
  type StoryEventReasonCode,
  type StoryMergeAction,
} from "@idhazh/common-contracts";
import { z } from "zod";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { assertNoAmbientProxy } from "@idhazh/model-guardrails/model-runtime";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import {
  EVENT_VERIFICATION_JSON_SCHEMA,
  readChatVerdict,
  readEventVerification,
  VERDICT_JSON_SCHEMA,
} from "./read-chat-verdict";
import type { SimilarityConfig } from "./read-similarity-config";
import {
  eventVerificationBoundedReading,
  eventVerificationReadingStamp,
  eventVerificationUserTurn,
  similarityBoundedReading,
  similarityReadingStamp,
  similarityUserTurn,
} from "./derive-similarity-reading";

const CHAT_RESPONSE_BYTES = 1_048_576;
const ObjectReply = z.record(z.string(), z.unknown());
const Count = z.int().nonnegative();
const ConflictingControls = new Set([
  "grammar", "grammar_triggers", "response_format", "json_schema", "logprobs", "top_logprobs", "max_completion_tokens", "n_cmpl",
  "response_fields", "reasoning_control", "reasoning_budget_tokens", "reasoning_budget_start_tag",
  "reasoning_budget_end_tag", "reasoning_budget_end_tags", "reasoning_budget_message",
  "logit_bias", "ignore_eos", "samplers", "n_predict", "prompt", "messages", "chat_template_kwargs",
  "grammar_lazy", "n_probs", "post_sampling_probs", "preserved_tokens", "return_tokens",
]);

export class ChatDeadline extends Error {
  constructor(readonly inFlight = false) { super("Similarity reached its admitted deadline"); }
}
class ChatTimeout extends Error {}
export type Meter = { calls: number; tokensIn: number; tokensOut: number; seconds: number; longest: number; usage: boolean };
export const meter = (): Meter => ({ calls: 0, tokensIn: 0, tokensOut: 0, seconds: 0, longest: 0, usage: true });
export class IncompletePair extends Error {
  constructor(readonly cost: Meter, readonly deadline: boolean, readonly timedOut: boolean) {
    super("Similarity pair did not finish");
  }
}

export function similarityChatRequest(config: SimilarityConfig, left: string, right: string) {
  const { judge, model, system } = config;
  const envelope = similarityBoundedReading(model, judge.bounded_thinking);
  const { max_tokens: _max, ...sampling } = model.sampling;
  const controls = {
    model: model.id, max_tokens: envelope.limit, n: 1, stream: false,
    cache_prompt: !Object.hasOwn({ ...model.server, ...judge.server_overrides }, "--no-cache-prompt"),
    response_format: { type: "json_schema", json_schema: {
      name: "similarity_verdict", strict: true, schema: VERDICT_JSON_SCHEMA,
    } }, stop: [],
    reasoning_budget_tokens: envelope.budget, reasoning_budget_message: "",
    chat_template_kwargs: { ...model.chat_template_kwargs, [model.thinking_kwarg!]: true },
    messages: [
      { role: "system", content: system },
      { role: "user", content: similarityUserTurn(left, right) },
    ],
  };
  if (Object.keys(sampling).some(key => key in controls || ConflictingControls.has(key))) {
    throw new Error("The similarity sampler overrides a chat judge control");
  }
  return { ...sampling, temperature: judge.judge_temperature, ...controls };
}

export function eventVerificationChatRequest(config: SimilarityConfig, left: string, right: string) {
  const { judge, model } = config;
  const verifySystem = config.verifySystem ?? config.system;
  const envelope = eventVerificationBoundedReading(model, judge.bounded_thinking);
  const { max_tokens: _max, ...sampling } = model.sampling;
  const controls = {
    model: model.id,
    max_tokens: envelope.limit,
    n: 1,
    stream: false,
    cache_prompt: !Object.hasOwn({ ...model.server, ...judge.server_overrides }, "--no-cache-prompt"),
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "story_event_verification",
        strict: true,
        schema: EVENT_VERIFICATION_JSON_SCHEMA,
      },
    },
    stop: [],
    reasoning_budget_tokens: envelope.budget,
    reasoning_budget_message: "",
    chat_template_kwargs: { ...model.chat_template_kwargs, [model.thinking_kwarg!]: true },
    messages: [
      { role: "system", content: verifySystem },
      { role: "user", content: eventVerificationUserTurn(left, right) },
    ],
  };
  if (Object.keys(sampling).some(key => key in controls || ConflictingControls.has(key))) {
    throw new Error("The similarity sampler overrides a chat judge control");
  }
  return { ...sampling, temperature: judge.judge_temperature, ...controls };
}

export function chatPairReader(config: SimilarityConfig, deadline: number, signal: AbortSignal) {
  const { judge, model, system, origin } = config;
  const envelope = similarityBoundedReading(model, judge.bounded_thinking);
  const stamp = {
    ...similarityReadingStamp(system, model.id, judge.judge_temperature, envelope.grammar), thinking_spans: 1,
  };
  const completionTimeoutMs = (judge.request_timeout_minutes ?? model.request_timeout_minutes) * 60_000;
  const checkTime = () => {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new ChatDeadline();
  };
  async function send(body: object, timeout: number) {
    checkTime();
    assertNoAmbientProxy();
    const left = deadline - performance.now();
    const limit = AbortSignal.timeout(Math.max(1, Math.floor(Math.min(timeout, left))));
    try {
      const response = await fetch(`${origin}/v1/chat/completions`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        redirect: "error", timeout: false, signal: AbortSignal.any([signal, limit]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Similarity chat operation failed");
      }
      return ObjectReply.parse(await readOwnedResponse(response, CHAT_RESPONSE_BYTES));
    } catch (error) {
      signal.throwIfAborted();
      if (limit.aborted) throw (left <= timeout ? new ChatDeadline(true) : new ChatTimeout());
      throw error;
    }
  }
  async function readPair(left: string, right: string) {
    const spent = meter();
    async function readOrder(a: string, b: string) {
      checkTime();
      const started = performance.now();
      spent.calls++;
      try {
        const reply = await send(similarityChatRequest(config, a, b), completionTimeoutMs);
        const usage = z.object({ prompt_tokens: Count, completion_tokens: Count }).safeParse(reply.usage);
        const sent = usage.success ? usage.data.prompt_tokens : 0;
        const made = usage.success ? usage.data.completion_tokens : 0;
        spent.tokensIn += sent;
        spent.tokensOut += made;
        spent.usage &&= usage.success;
        return { ...readChatVerdict(reply), sent };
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
      if (error instanceof ChatDeadline || error instanceof ChatTimeout) {
        throw new IncompletePair(spent, error instanceof ChatDeadline,
          error instanceof ChatTimeout || error.inFlight);
      }
      throw error;
    }
  }
  return { checkTime, readPair, stamp };
}

const DIFFERENT_REASON_PRIORITY = new Map<StoryEventReasonCode, number>(
  STORY_DIFFERENT_REASON_CODES.map((code, idx) => [code, idx]),
);

function resolveDifferentReasonPriority(a: StoryEventReasonCode, b: StoryEventReasonCode): StoryEventReasonCode {
  if (a === b) return a;
  const pA = DIFFERENT_REASON_PRIORITY.get(a) ?? 99;
  const pB = DIFFERENT_REASON_PRIORITY.get(b) ?? 99;
  return pA <= pB ? a : b;
}

export function eventVerificationChatReader(config: SimilarityConfig, deadline: number, signal: AbortSignal) {
  const { judge, model, origin } = config;
  const verifySystem = config.verifySystem ?? config.system;
  const envelope = eventVerificationBoundedReading(model, judge.bounded_thinking);
  const stamp = eventVerificationReadingStamp(verifySystem, model.id, judge.judge_temperature, envelope.grammar);
  const completionTimeoutMs = (judge.request_timeout_minutes ?? model.request_timeout_minutes) * 60_000;

  const checkTime = () => {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new ChatDeadline();
  };

  async function send(body: object, timeout: number) {
    checkTime();
    assertNoAmbientProxy();
    const left = deadline - performance.now();
    const limit = AbortSignal.timeout(Math.max(1, Math.floor(Math.min(timeout, left))));
    try {
      const response = await fetch(`${origin}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        timeout: false,
        signal: AbortSignal.any([signal, limit]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Event verification chat operation failed");
      }
      return ObjectReply.parse(await readOwnedResponse(response, CHAT_RESPONSE_BYTES));
    } catch (error) {
      signal.throwIfAborted();
      if (limit.aborted) throw (left <= timeout ? new ChatDeadline(true) : new ChatTimeout());
      throw error;
    }
  }

  async function verifyPair(input: {
    leftMemberIds: readonly string[];
    rightMemberIds: readonly string[];
    leftText: string;
    rightText: string;
    decisionStratum: StoryDecisionStratum;
    baselineDecision: StoryMergeAction;
    enforce?: boolean;
  }): Promise<{ decision: StoryEventDecision; readingsAgree: boolean; spent: Meter }> {
    const spent = meter();
    const cleanLeft = sanitizeText(input.leftText);
    const cleanRight = sanitizeText(input.rightText);

    async function readDirection(firstRaw: string, secondRaw: string, firstClean: string, secondClean: string) {
      checkTime();
      const started = performance.now();
      spent.calls++;
      try {
        const reply = await send(eventVerificationChatRequest(config, firstRaw, secondRaw), completionTimeoutMs);
        const usage = z.object({ prompt_tokens: Count, completion_tokens: Count }).safeParse(reply.usage);
        spent.tokensIn += usage.success ? usage.data.prompt_tokens : 0;
        spent.tokensOut += usage.success ? usage.data.completion_tokens : 0;
        spent.usage &&= usage.success;
        return readEventVerification(reply, firstClean, secondClean);
      } finally {
        const call = (performance.now() - started) / 1000;
        spent.seconds += call;
        spent.longest = Math.max(spent.longest, call);
      }
    }

    let forward: Awaited<ReturnType<typeof readDirection>>;
    let swapped: Awaited<ReturnType<typeof readDirection>>;
    try {
      forward = await readDirection(input.leftText, input.rightText, cleanLeft, cleanRight);
      swapped = await readDirection(input.rightText, input.leftText, cleanRight, cleanLeft);
    } catch (error) {
      if (error instanceof ChatDeadline || error instanceof ChatTimeout) {
        const decision = buildVerifiedStoryEventDecision({
          leftMemberIds: input.leftMemberIds,
          rightMemberIds: input.rightMemberIds,
          decisionStratum: input.decisionStratum,
          baselineDecision: input.baselineDecision,
          finalDecision: input.enforce && input.baselineDecision === "keep_separate" ? "defer" : input.baselineDecision,
          verificationStatus: "budget_exhausted",
          eventRelation: null,
          reasonCode: null,
          sanitizedLeft: cleanLeft,
          sanitizedRight: cleanRight,
          modelId: model.id,
          modelDigest: model.sha256,
          promptDigest: stamp.prompt_digest,
          grammarDigest: stamp.grammar_digest,
        });
        return { decision, readingsAgree: false, spent };
      }
      throw error;
    }

    if (forward.status !== "completed" || swapped.status !== "completed") {
      const decision = buildVerifiedStoryEventDecision({
        leftMemberIds: input.leftMemberIds,
        rightMemberIds: input.rightMemberIds,
        decisionStratum: input.decisionStratum,
        baselineDecision: input.baselineDecision,
        finalDecision: input.enforce && input.baselineDecision === "keep_separate" ? "defer" : input.baselineDecision,
        verificationStatus: "invalid_output",
        eventRelation: null,
        reasonCode: null,
        sanitizedLeft: cleanLeft,
        sanitizedRight: cleanRight,
        modelId: model.id,
        modelDigest: model.sha256,
        promptDigest: stamp.prompt_digest,
        grammarDigest: stamp.grammar_digest,
      });
      return { decision, readingsAgree: false, spent };
    }

    const swappedLeftQuote = swapped.right_evidence;
    const swappedRightQuote = swapped.left_evidence;
    const leftQuotes = [...new Set([forward.left_evidence, swappedLeftQuote].filter((q): q is string => q !== null))].slice(0, 3);
    const rightQuotes = [...new Set([forward.right_evidence, swappedRightQuote].filter((q): q is string => q !== null))].slice(0, 3);

    if (forward.event_relation !== swapped.event_relation) {
      const decision = buildVerifiedStoryEventDecision({
        leftMemberIds: input.leftMemberIds,
        rightMemberIds: input.rightMemberIds,
        decisionStratum: input.decisionStratum,
        baselineDecision: input.baselineDecision,
        finalDecision: input.baselineDecision,
        verificationStatus: "completed",
        eventRelation: "insufficient_evidence",
        reasonCode: "insufficient_evidence",
        evidence: {
          left_quotes: forward.left_evidence !== null ? [forward.left_evidence] : [],
          right_quotes: forward.right_evidence !== null ? [forward.right_evidence] : [],
        },
        sanitizedLeft: cleanLeft,
        sanitizedRight: cleanRight,
        modelId: model.id,
        modelDigest: model.sha256,
        promptDigest: stamp.prompt_digest,
        grammarDigest: stamp.grammar_digest,
      });
      return { decision, readingsAgree: false, spent };
    }

    const eventRelation = forward.event_relation;
    const reasonCode: StoryEventReasonCode =
      eventRelation === "same_event"
        ? "same_occurrence"
        : eventRelation === "insufficient_evidence"
          ? "insufficient_evidence"
          : resolveDifferentReasonPriority(forward.reason_code, swapped.reason_code);

    let finalDecision = input.baselineDecision;
    if (input.enforce) {
      if (eventRelation === "same_event") finalDecision = "merge";
      else if (eventRelation === "different_event") finalDecision = "keep_separate";
    }

    const decision = buildVerifiedStoryEventDecision({
      leftMemberIds: input.leftMemberIds,
      rightMemberIds: input.rightMemberIds,
      decisionStratum: input.decisionStratum,
      baselineDecision: input.baselineDecision,
      finalDecision,
      fallbackDecisionOnInvalidOutput: input.enforce && input.baselineDecision === "keep_separate" ? "defer" : input.baselineDecision,
      verificationStatus: "completed",
      eventRelation,
      reasonCode,
      evidence: { left_quotes: leftQuotes, right_quotes: rightQuotes },
      sanitizedLeft: cleanLeft,
      sanitizedRight: cleanRight,
      requireNonEmptyEvidence: true,
      modelId: model.id,
      modelDigest: model.sha256,
      promptDigest: stamp.prompt_digest,
      grammarDigest: stamp.grammar_digest,
    });
    return { decision, readingsAgree: decision.verification_status === "completed", spent };
  }

  return { checkTime, verifyPair, stamp };
}
