/** Declare the model facts and reply shape used by Guardrails. */
export type ActiveModelRuntime = {
  modelsFile: string;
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
