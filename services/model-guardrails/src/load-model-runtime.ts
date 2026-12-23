/** Read model settings for historical canary attribution without opening a connection. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import { decideDigestThinking } from "./decide-digest-thinking";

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

export const GuardrailsModelFileSchema = z.object({ summarizer: ModelEntrySchema });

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

export async function loadActiveModelRuntime(
  configRoot: string,
  modelsFile: string,
  baseUrl: string,
  summarizerReasoning?: SummarizerReasoning,
): Promise<ActiveModelRuntime> {
  const raw = await readFile(join(configRoot, modelsFile), "utf8");
  const { summarizer } = GuardrailsModelFileSchema.parse(JSON.parse(raw));
  if (summarizer.declared_for !== summarizer.sha256) {
    throw new Error(`Model settings in ${modelsFile} are not declared for its historical weights`);
  }
  const thinkingEnabled = decideDigestThinking({
    summarizerReasoning, presetThinks: summarizer.thinking_close !== null, modelsFile,
  });
  const { chat_template_kwargs: chatTemplateKwargs } = buildReasoningRequestFields({
    chatTemplateKwargs: summarizer.chat_template_kwargs, thinking: thinkingEnabled,
  });
  return {
    modelId: summarizer.id,
    modelSha256: summarizer.sha256,
    baseUrl: baseUrl.replace(/\/+$/u, ""),
    timeoutMs: Math.round(summarizer.request_timeout_minutes * 60_000),
    sampling: summarizer.sampling,
    cachePrompt: "--cache-prompt" in summarizer.server && summarizer.server["--cache-prompt"] !== false,
    chatTemplateKwargs,
    thinkingEnabled,
    reasoningDelimiters: summarizer.reasoning_delimiters,
  };
}
