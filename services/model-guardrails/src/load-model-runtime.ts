/** Load the active model declaration and dispatch strict JSON-schema completions to llama-server. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import { decideDigestThinking } from "./decide-digest-thinking";
import { readChatCompletion } from "./read-chat-completion";

const ModelEntrySchema = z.object({
  id: SlugSchema,
  sha256: Sha256Schema,
  declared_for: Sha256Schema,
  request_timeout_minutes: z.number().positive().finite(),
  sampling: z.record(z.string(), z.unknown()),
  server: z.record(z.string(), z.unknown()),
  chat_template_kwargs: z.record(z.string(), z.unknown()).default({}),
  thinking_close: z.string().min(1).nullable().default(null),
  reasoning_delimiters: z.tuple([z.string().min(1), z.string().min(1)]).nullable().default(null),
});

export const GuardrailsModelFileSchema = z.object({
  summarizer: ModelEntrySchema,
});

export type ActiveModelRuntime = {
  modelId: string;
  modelSha256: string;
  baseUrl: string;
  timeoutMs: number;
  sampling: Record<string, unknown>;
  cachePrompt: boolean;
  chatTemplateKwargs: Record<string, unknown>;
  /** Whether this run thinks: the preset's own declaration, or the digest's `summarizer_reasoning` where the caller passed one. */
  thinkingEnabled: boolean;
  reasoningDelimiters: readonly [string, string] | null;
};

export const SUMMARY_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary"],
  properties: {
    title: { type: "string", minLength: 1 },
    summary: { type: "string", minLength: 1 },
  },
} as const;

const COMPLETION_DISABLERS = new Set(["grammar", "grammar_lazy", "grammar_triggers", "response_format"]);
const MAX_RESPONSE_BYTES = 1_048_576;

export class ModelHttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
    readonly context?: { promptTokens: number | null; windowTokens: number | null },
  ) {
    super(`Model server returned HTTP ${status} for ${url}`);
    this.name = "ModelHttpError";
  }
}

export class ModelResponseError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ModelResponseError";
  }
}

/** Read only the bounded native context refusal, never its message text. */
export async function readModelHttpError(response: Response, url: string, signal?: AbortSignal): Promise<ModelHttpError> {
  if (response.status !== 400 || response.body === null) {
    await response.body?.cancel();
    return new ModelHttpError(response.status, url);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        return new ModelHttpError(response.status, url);
      }
      chunks.push(value);
    }
  } catch (error) {
    signal?.throwIfAborted();
    return new ModelHttpError(response.status, url);
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return new ModelHttpError(response.status, url);
  }
  const shape = z.object({
    error: z.object({
      type: z.literal("exceed_context_size_error"),
      n_prompt_tokens: z.unknown().optional(),
      n_ctx: z.unknown().optional(),
    }),
  }).safeParse(parsed);
  const prompt = shape.success ? z.int().nonnegative().safe().safeParse(shape.data.error.n_prompt_tokens) : undefined;
  const window = shape.success ? z.int().positive().safe().safeParse(shape.data.error.n_ctx) : undefined;
  return new ModelHttpError(response.status, url, shape.success ? {
    promptTokens: prompt?.success ? prompt.data : null,
    windowTokens: window?.success ? window.data : null,
  } : undefined);
}

export type NativeCompletionReply = {
  content: string;
  reasoningContent: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
};

export type ModelTransport = (
  url: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<Record<string, unknown>>;

/**
 * `summarizerReasoning` is the digest's optional setting of that name, and only digest-side callers pass it. Left out, the
 * preset decides: the run thinks when it declares `thinking_close`, which is what a judge loading its own preset reads
 * back as `thinkingEnabled`.
 */
export async function loadActiveModelRuntime(
  configRoot: string,
  modelsFile: string,
  baseUrl: string,
  summarizerReasoning?: SummarizerReasoning,
): Promise<ActiveModelRuntime> {
  const raw = await readFile(join(configRoot, modelsFile), "utf8");
  const { summarizer } = GuardrailsModelFileSchema.parse(JSON.parse(raw));
  if (summarizer.declared_for !== summarizer.sha256) {
    throw new Error(`Model settings in ${modelsFile} are not declared for sha256 ${summarizer.sha256}`);
  }
  const thinkingEnabled = decideDigestThinking({
    summarizerReasoning, presetThinks: summarizer.thinking_close !== null, modelsFile,
  });
  const { chat_template_kwargs: chatTemplateKwargs } = buildReasoningRequestFields({
    chatTemplateKwargs: summarizer.chat_template_kwargs,
    thinking: thinkingEnabled,
  });
  const cachePrompt = "--cache-prompt" in summarizer.server && summarizer.server["--cache-prompt"] !== false;
  return {
    modelId: summarizer.id,
    modelSha256: summarizer.sha256,
    baseUrl: baseUrl.replace(/\/+$/, ""),
    timeoutMs: Math.round(summarizer.request_timeout_minutes * 60_000),
    sampling: summarizer.sampling,
    cachePrompt,
    chatTemplateKwargs,
    thinkingEnabled,
    reasoningDelimiters: summarizer.reasoning_delimiters,
  };
}

const PROXY_ENV_KEYS = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"] as const;

export function assertNoAmbientProxy(env: Record<string, string | undefined> = process.env): void {
  for (const key of PROXY_ENV_KEYS) {
    const value = env[key];
    if (value !== undefined && value.trim() !== "") {
      throw new Error(`Ambient proxy variable ${key} is refused for operator-controlled model traffic`);
    }
  }
}

export async function defaultModelTransport(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  assertNoAmbientProxy();
  const combined = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "error",
    // Model requests have their own config timeout (15-22.1 min); disable Bun's 5-min idle cutoff.
    timeout: false,
    signal: combined,
  } satisfies RequestInit & { timeout: false; signal: AbortSignal });
  if (!response.ok) {
    throw await readModelHttpError(response, url, combined);
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_RESPONSE_BYTES) {
    throw new ModelResponseError(`Model server response exceeded ${MAX_RESPONSE_BYTES} bytes`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
  } catch (error) {
    throw new ModelResponseError("Model server response is not valid UTF-8 JSON", error);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ModelResponseError("Model server response must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

export async function requestCanaryCompletion(input: {
  runtime: ActiveModelRuntime;
  systemPrompt: string;
  userPrompt: string;
  seedOverride?: number;
  signal?: AbortSignal;
  transport?: ModelTransport;
}): Promise<NativeCompletionReply> {
  const send = input.transport ?? defaultModelTransport;
  const { runtime } = input;
  const templateBody: Record<string, unknown> = {
    messages: [
      { role: "system", content: input.systemPrompt },
      { role: "user", content: input.userPrompt },
    ],
    add_generation_prompt: true,
    chat_template_kwargs: runtime.chatTemplateKwargs,
  };
  const rendered = await send(`${runtime.baseUrl}/apply-template`, templateBody, runtime.timeoutMs, input.signal);
  const prompt = rendered.prompt;
  if (typeof prompt !== "string" || prompt.length === 0) {
    throw new Error("Model server /apply-template did not return a non-empty prompt");
  }

  const samplingCopy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(runtime.sampling)) {
    if (!COMPLETION_DISABLERS.has(key)) {
      samplingCopy[key] = value;
    }
  }
  if (input.seedOverride !== undefined) {
    samplingCopy.seed = input.seedOverride;
  }

  const completionPayload: Record<string, unknown> = {
    ...samplingCopy,
    model: runtime.modelId,
    messages: templateBody.messages,
    chat_template_kwargs: runtime.chatTemplateKwargs,
    stream: false,
    cache_prompt: runtime.cachePrompt,
    response_format: {
      type: "json_schema",
      json_schema: { name: "summary", strict: true, schema: SUMMARY_OUTPUT_SCHEMA },
    },
  };
  const reply = readChatCompletion(await send(
    `${runtime.baseUrl}/v1/chat/completions`, completionPayload, runtime.timeoutMs, input.signal,
  ));
  const { content, reasoningContent, promptTokens, completionTokens } = reply;
  return { content, reasoningContent, promptTokens, completionTokens };
}
