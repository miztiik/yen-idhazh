/** How are a model's chat-template turn markers derived from /apply-template and checked against the source-text cleaner? */
import { explainSurvivingTurnMarker } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { callLocalJsonApi } from "./call-local-http";
import {
  GeneratedAnswerSchema,
  GenerationReceiptSchema,
  SUMMARY_EVAL_VERSION,
  textSha256,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type { GenerationReceipt, LoadedModel, PreparedRun } from "./contracts/summary-eval-artifacts.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import type { ManualInputs } from "./read-dispatch-inputs";
import type { SelectedEvaluationModel, SummarizerEntry } from "./select-evaluation-model";

export const PROBE_SYSTEM = "You are a probe." as const;
export const PROBE_USER = "Answer with the one word this shape allows." as const;
export const PROBE_FOLLOW_UP = "Answer once more." as const;
export const PROBE_REPLY = "The earlier reply." as const;

const DEFAULT_MAX_TOKENS = 8192;
const DISALLOWED_SAMPLING_KEYS = new Set([
  "logit_bias",
  "ignore_eos",
  "samplers",
  "json_schema",
  "grammar",
  "n_predict",
  "grammar_lazy",
  "grammar_triggers",
  "response_format",
  "messages",
  "model",
  "stream",
  "chat_template_kwargs",
]);

const GENERATED_ANSWER_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary"],
  properties: {
    title: { type: "string", minLength: 1 },
    summary: { type: "string", minLength: 1 },
  },
} as const;

const ApplyTemplateResponseSchema = z.object({
  prompt: z.string(),
});

const NativeChoiceSchema = z.object({
  index: z.int(),
  finish_reason: z.string().nullable().default(null),
  message: z.object({
    content: z.string().nullable().default(null),
    reasoning_content: z.string().nullable().optional(),
  }),
});

const NativeCompletionEnvelopeSchema = z.union([
  z.object({
    model: z.string().min(1),
    choices: z.array(NativeChoiceSchema),
  }),
  z.object({
    error: z.unknown(),
  }),
]);

export interface DerivedTurnMarkers {
  readonly turnOpeningForRole: (role: "system" | "user") => string;
  readonly turnClosing: string;
  readonly replyOpening: string;
  readonly replyOpeningThinking: string;
  readonly systemPlacement: "own_turn" | "fold_into_first_user";
  readonly systemJoiner: string;
  readonly thinkingClose: string | null;
  readonly thinkingKwarg: string | null;
  readonly chatTemplateKwargs: Readonly<Record<string, unknown>>;
}

function findSingleOccurrence(rendered: string, sentinel: string): number {
  const first = rendered.indexOf(sentinel);
  if (first < 0 || rendered.indexOf(sentinel, first + sentinel.length) >= 0) {
    throw new Error("Expected sentinel to appear exactly once in template rendering");
  }
  return first;
}

function sharedPrefix(a: string, b: string): string {
  let idx = 0;
  const limit = Math.min(a.length, b.length);
  while (idx < limit && a[idx] === b[idx]) idx += 1;
  return a.slice(0, idx);
}

function sharedSuffix(a: string, b: string): string {
  let count = 0;
  const limit = Math.min(a.length, b.length);
  while (count < limit && a[a.length - 1 - count] === b[b.length - 1 - count]) count += 1;
  return count === 0 ? "" : a.slice(a.length - count);
}

export function buildTemplateKwargs(
  baseKwargs: Readonly<Record<string, unknown>>,
  thinkingKwarg: string | null,
  thinking: boolean,
): Record<string, unknown> {
  return {
    ...baseKwargs,
    ...(thinkingKwarg === null ? {} : { [thinkingKwarg]: thinking }),
  };
}

export function deriveTurnMarkersFromRenderings(input: {
  modelId: string;
  plain: string;
  thinking: string;
  history: string;
  thinkingClose: string | null;
  thinkingKwarg: string | null;
  chatTemplateKwargs?: Readonly<Record<string, unknown>>;
}): DerivedTurnMarkers {
  const userOpeningAt = findSingleOccurrence(input.history, PROBE_USER);
  const replyAt = findSingleOccurrence(input.history, PROBE_REPLY);
  const followUpAt = findSingleOccurrence(input.history, PROBE_FOLLOW_UP);
  if (!(userOpeningAt < replyAt && replyAt < followUpAt)) {
    throw new Error("Model template reordered conversation turns");
  }
  const userOpening = input.history.slice(0, userOpeningAt);
  const seam = input.history.slice(replyAt + PROBE_REPLY.length, followUpAt);
  if (!userOpening || !seam.endsWith(userOpening) || seam === userOpening) {
    throw new Error("Model template seam does not match turn opening");
  }
  const turnClosing = seam.slice(0, seam.length - userOpening.length);
  const historyTail = input.history.slice(followUpAt + PROBE_FOLLOW_UP.length);
  if (!historyTail.startsWith(turnClosing) || historyTail === turnClosing) {
    throw new Error("Model template tail does not close final turn before reply");
  }
  const replyOpening = historyTail.slice(turnClosing.length);

  const systemAt = findSingleOccurrence(input.plain, PROBE_SYSTEM);
  const userAt = findSingleOccurrence(input.plain, PROBE_USER);
  if (systemAt > userAt) {
    throw new Error("Model template placed system turn behind user turn");
  }
  const head = input.plain.slice(0, systemAt);
  const between = input.plain.slice(systemAt + PROBE_SYSTEM.length, userAt);
  if (input.plain.slice(userAt + PROBE_USER.length) !== `${turnClosing}${replyOpening}`) {
    throw new Error("Model template ended two-turn conversation inconsistently");
  }

  let systemPlacement: "own_turn" | "fold_into_first_user";
  let systemJoiner: string;
  let front: string;
  let back: string;

  if (between === `${turnClosing}${userOpening}`) {
    systemPlacement = "own_turn";
    systemJoiner = "";
    front = sharedPrefix(head, userOpening);
    back = sharedSuffix(head.slice(front.length), userOpening.slice(front.length));
    if (`${front}system${back}` !== head || `${front}user${back}` !== userOpening) {
      throw new Error("Model template role openings differ outside role name");
    }
  } else if (head === userOpening && between.length > 0) {
    systemPlacement = "fold_into_first_user";
    systemJoiner = between;
    const roleIdx = userOpening.indexOf("user");
    if (roleIdx < 0 || userOpening.indexOf("user", roleIdx + 4) >= 0) {
      throw new Error("Folded user turn opening does not contain 'user' once");
    }
    front = userOpening.slice(0, roleIdx);
    back = userOpening.slice(roleIdx + 4);
  } else {
    throw new Error("Unsupported system turn placement in model template");
  }

  const thinkingUserAt = findSingleOccurrence(input.thinking, PROBE_USER);
  const thinkingTail = input.thinking.slice(thinkingUserAt + PROBE_USER.length);
  if (!thinkingTail.startsWith(turnClosing) || thinkingTail === turnClosing) {
    throw new Error("Reasoning switch altered turn closing boundary");
  }
  const replyOpeningThinking = thinkingTail.slice(turnClosing.length);

  const turnOpeningForRole = (role: "system" | "user") => `${front}${role}${back}`;
  const forgeableMarkers = [
    turnOpeningForRole("system"),
    turnOpeningForRole("user"),
    turnClosing,
    replyOpening,
    replyOpeningThinking,
  ];
  for (const marker of forgeableMarkers) {
    if (explainSurvivingTurnMarker(marker) !== null) {
      throw new Error(`Derived turn marker for ${input.modelId} would survive source-text sanitization`);
    }
  }

  return {
    turnOpeningForRole,
    turnClosing,
    replyOpening,
    replyOpeningThinking,
    systemPlacement,
    systemJoiner,
    thinkingClose: input.thinkingClose,
    thinkingKwarg: input.thinkingKwarg,
    chatTemplateKwargs: { ...(input.chatTemplateKwargs ?? {}) },
  };
}

export async function probeServerTurnMarkers(
  selected: SelectedEvaluationModel,
  settings: WorkflowSettings,
  signal?: AbortSignal,
): Promise<DerivedTurnMarkers> {
  const entry = selected.entry;
  const twoTurns = [
    { role: "system", content: PROBE_SYSTEM },
    { role: "user", content: PROBE_USER },
  ];

  async function renderConversation(
    messages: readonly { role: string; content: string }[],
    thinking: boolean,
  ): Promise<string> {
    const kwargs = buildTemplateKwargs(entry.chat_template_kwargs, entry.thinking_kwarg, thinking);
    const body: Record<string, unknown> = {
      messages,
      ...(Object.keys(kwargs).length > 0 ? { chat_template_kwargs: kwargs } : {}),
    };
    const encoded = Buffer.from(JSON.stringify(body), "utf8");
    if (encoded.byteLength > settings.max_generation_request_bytes) {
      throw new WorkflowError("INPUT_TOO_LARGE", "health", "llama");
    }
    const { status, data } = await callLocalJsonApi({
      method: "POST",
      url: `${selected.native.base_url}/apply-template`,
      schema: ApplyTemplateResponseSchema,
      timeoutMs: settings.http_connect_timeout_ms,
      maxResponseBytes: settings.native_max_metadata_bytes,
      service: "llama",
      phase: "health",
      bodyBytes: encoded,
      signal,
    });
    if (status !== 200) {
      throw new WorkflowError("HEALTH_FAILED", "health", "llama", status);
    }
    return data.prompt;
  }

  const plain = await renderConversation(twoTurns, false);
  const thinking = entry.thinking_kwarg !== null ? await renderConversation(twoTurns, true) : plain;
  const history = await renderConversation(
    [
      { role: "user", content: PROBE_USER },
      { role: "assistant", content: PROBE_REPLY },
      { role: "user", content: PROBE_FOLLOW_UP },
    ],
    false,
  );
  try {
    return deriveTurnMarkersFromRenderings({
      modelId: entry.id,
      plain,
      thinking,
      history,
      thinkingClose: entry.thinking_close,
      thinkingKwarg: entry.thinking_kwarg,
      chatTemplateKwargs: entry.chat_template_kwargs,
    });
  } catch {
    throw new WorkflowError("MODEL_INVALID", "health", "llama");
  }
}

export function buildConstrainedSummaryPayload(input: {
  entry: SummarizerEntry;
  systemPrompt: string;
  sourceText: string;
  markers: DerivedTurnMarkers;
}): Record<string, unknown> {
  if ("max_tokens" in input.entry.sampling && "n_predict" in input.entry.sampling) {
    throw new Error("sampling may not set both max_tokens and n_predict");
  }
  for (const key of Object.keys(input.entry.sampling)) {
    if (DISALLOWED_SAMPLING_KEYS.has(key)) {
      throw new Error(`sampling may not set ${key}`);
    }
  }
  const kwargs = buildTemplateKwargs(
    input.markers.chatTemplateKwargs,
    input.markers.thinkingKwarg,
    input.markers.thinkingClose !== null,
  );
  return {
    max_tokens: DEFAULT_MAX_TOKENS,
    ...input.entry.sampling,
    model: input.entry.id,
    messages: [
      { role: "system", content: input.systemPrompt },
      { role: "user", content: input.sourceText },
    ],
    stream: false,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "summary",
        strict: true,
        schema: GENERATED_ANSWER_JSON_SCHEMA,
      },
    },
    ...(Object.keys(kwargs).length > 0 ? { chat_template_kwargs: kwargs } : {}),
  };
}

export function extractCompletionAnswerContent(
  content: string,
  reasoningContent: string | null | undefined,
  reasoningDelimiters: readonly [string, string] | null,
): string {
  if (typeof reasoningContent === "string" && reasoningContent.length > 0) {
    return content;
  }
  if (reasoningDelimiters === null) {
    return content;
  }
  const [openTag, closeTag] = reasoningDelimiters;
  let remaining = content.trimStart();
  let stripped = false;
  while (remaining.startsWith(openTag)) {
    const closeIdx = remaining.indexOf(closeTag, openTag.length);
    if (closeIdx < 0) {
      throw new Error("Unclosed inline reasoning delimiter in model output");
    }
    remaining = remaining.slice(closeIdx + closeTag.length).trimStart();
    stripped = true;
  }
  return stripped ? remaining : content;
}

export async function generateNativeSummary(input: {
  inputs: ManualInputs;
  prepared: PreparedRun;
  selected: SelectedEvaluationModel;
  loaded: LoadedModel;
  markers: DerivedTurnMarkers;
  settings: WorkflowSettings;
  signal?: AbortSignal | undefined;
}): Promise<GenerationReceipt> {
  const { inputs, prepared, selected, loaded, markers, settings } = input;
  if (
    prepared.status !== "complete"
    || selected.identity.models_file !== prepared.selected.models_file
    || selected.identity.declaration_sha256 !== prepared.selected.declaration_sha256
    || selected.identity.model_id !== prepared.selected.model_id
    || selected.identity.sha256 !== prepared.selected.sha256
    || textSha256(inputs.source_text) !== prepared.source_sha256
    || inputs.reference_summary_sha256 !== prepared.reference_summary_sha256
    || inputs.evaluate_relevance !== prepared.evaluate_relevance
    || loaded.sha256 !== selected.identity.sha256
    || loaded.model_id !== selected.identity.model_id
    || loaded.weights_path !== `backend/models/${selected.identity.filename}`
  ) {
    throw new WorkflowError("RECEIPT_INVALID", "generation");
  }

  let bodyBytes: Buffer;
  try {
    const payload = buildConstrainedSummaryPayload({
      entry: selected.entry,
      systemPrompt: settings.generation_instruction,
      sourceText: inputs.source_text,
      markers,
    });
    bodyBytes = Buffer.from(JSON.stringify(payload), "utf8");
  } catch {
    throw new WorkflowError("MODEL_INVALID", "generation", "llama");
  }
  if (bodyBytes.byteLength > settings.max_generation_request_bytes) {
    throw new WorkflowError("INPUT_TOO_LARGE", "generation");
  }

  const { status, data } = await callLocalJsonApi({
    method: "POST",
    url: `${selected.native.base_url}/v1/chat/completions`,
    schema: NativeCompletionEnvelopeSchema,
    timeoutMs: selected.native.request_timeout_ms + settings.http_connect_timeout_ms,
    maxResponseBytes: settings.max_generation_response_bytes,
    service: "llama",
    phase: "generation",
    bodyBytes,
    signal: input.signal,
  });

  if (status !== 200 || !("choices" in data)) {
    throw new WorkflowError("GENERATION_FAILED", "generation", "llama", status);
  }
  const choice = data.choices[0];
  if (data.choices.length !== 1 || choice === undefined || choice.index !== 0) {
    throw new WorkflowError("GENERATION_FAILED", "generation", "llama", status);
  }
  if (choice.finish_reason !== "stop") {
    throw new WorkflowError("GENERATION_INCOMPLETE", "generation", "llama", status);
  }
  if (data.model !== loaded.model_id) {
    throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "generation", "llama", status);
  }

  let answerSummary: string;
  try {
    const cleaned = extractCompletionAnswerContent(
      choice.message.content ?? "",
      choice.message.reasoning_content,
      selected.entry.reasoning_delimiters,
    );
    const parsedAnswer = GeneratedAnswerSchema.parse(JSON.parse(cleaned));
    answerSummary = parsedAnswer.summary;
  } catch {
    throw new WorkflowError("GENERATION_FAILED", "generation", "llama", status);
  }

  return GenerationReceiptSchema.parse({
    version: SUMMARY_EVAL_VERSION,
    run: prepared.run,
    selected: prepared.selected,
    loaded,
    source_sha256: prepared.source_sha256,
    reference_summary_sha256: prepared.reference_summary_sha256,
    evaluate_relevance: prepared.evaluate_relevance,
    summary_sha256: textSha256(answerSummary),
    summary_text: answerSummary,
    status: "complete",
    errors: [],
  });
}
