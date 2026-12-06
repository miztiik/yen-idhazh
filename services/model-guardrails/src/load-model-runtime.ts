/** Load the active model declaration and dispatch strict JSON-schema completions to llama-server. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";

const ModelEntrySchema = z.object({
  id: SlugSchema,
  sha256: Sha256Schema,
  declared_for: Sha256Schema,
  request_timeout_minutes: z.number().positive().finite(),
  sampling: z.record(z.string(), z.unknown()),
  server: z.record(z.string(), z.unknown()),
  chat_template_kwargs: z.record(z.string(), z.unknown()).default({}),
  thinking_kwarg: z.string().min(1).nullable().default(null),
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
  captureRequest?: (body: string) => Promise<void>,
) => Promise<Record<string, unknown>>;

export async function loadActiveModelRuntime(
  configRoot: string,
  modelsFile: string,
  baseUrl: string,
): Promise<ActiveModelRuntime> {
  return parseActiveModelRuntime(await readFile(join(configRoot, modelsFile), "utf8"), modelsFile, baseUrl);
}

export function parseActiveModelRuntime(raw: string, modelsFile: string, baseUrl: string): ActiveModelRuntime {
  const { summarizer } = GuardrailsModelFileSchema.parse(JSON.parse(raw));
  if (summarizer.declared_for !== summarizer.sha256) {
    throw new Error(`Model settings in ${modelsFile} are not declared for sha256 ${summarizer.sha256}`);
  }
  const thinkingEnabled = summarizer.thinking_close !== null;
  const chatTemplateKwargs: Record<string, unknown> = { ...summarizer.chat_template_kwargs };
  if (summarizer.thinking_kwarg !== null && !(summarizer.thinking_kwarg in chatTemplateKwargs)) {
    chatTemplateKwargs[summarizer.thinking_kwarg] = thinkingEnabled;
  }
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
  captureRequest?: (body: string) => Promise<void>,
): Promise<Record<string, unknown>> {
  assertNoAmbientProxy();
  const combined = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  const body = JSON.stringify(payload);
  if (captureRequest) {
    combined.throwIfAborted();
    await captureRequest(body);
    combined.throwIfAborted();
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    redirect: "error",
    // Model requests have their own config timeout (15-22.1 min); disable Bun's 5-min idle cutoff.
    timeout: false,
    signal: combined,
  } satisfies RequestInit & { timeout: false; signal: AbortSignal });
  if (!response.ok) {
    throw new Error(`Model server returned HTTP ${response.status} for ${url}`);
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_RESPONSE_BYTES) {
    throw new Error(`Model server response exceeded ${MAX_RESPONSE_BYTES} bytes`);
  }
  const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Model server response must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function asNonNegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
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
    ...(Object.keys(runtime.chatTemplateKwargs).length > 0
      ? { chat_template_kwargs: runtime.chatTemplateKwargs }
      : {}),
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
    prompt,
    stream: false,
    cache_prompt: runtime.cachePrompt,
    json_schema: SUMMARY_OUTPUT_SCHEMA,
  };
  const reply = await send(`${runtime.baseUrl}/completions`, completionPayload, runtime.timeoutMs, input.signal);
  const content = typeof reply.content === "string"
    ? reply.content
    : Array.isArray(reply.choices) && typeof (reply.choices[0] as { text?: unknown })?.text === "string"
      ? ((reply.choices[0] as { text: string }).text)
      : "";
  const reasoningContent = typeof reply.reasoning_content === "string" && reply.reasoning_content.length > 0
    ? reply.reasoning_content
    : null;
  const timings = typeof reply.timings === "object" && reply.timings !== null
    ? (reply.timings as Record<string, unknown>)
    : {};
  const usage = typeof reply.usage === "object" && reply.usage !== null
    ? (reply.usage as Record<string, unknown>)
    : {};
  const promptTokens = asNonNegativeInt(usage.prompt_tokens) ?? asNonNegativeInt(timings.prompt_n);
  const completionTokens = asNonNegativeInt(usage.completion_tokens) ?? asNonNegativeInt(timings.predicted_n);
  return { content, reasoningContent, promptTokens, completionTokens };
}
