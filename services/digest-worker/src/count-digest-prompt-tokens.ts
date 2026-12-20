/** Render and count the exact messages sent to the model. */
import { z } from "zod";
import type { ActiveModelRuntime, ModelTransport } from "@idhazh/model-guardrails/model-runtime";

const TokenizedPrompt = z.object({ tokens: z.array(z.int().nonnegative().safe()).min(1) });

export async function renderDigestPrompt(input: {
  runtime: ActiveModelRuntime; transport: ModelTransport; messages: unknown;
  chatTemplateKwargs?: unknown; signal: AbortSignal; addGenerationPrompt?: boolean;
}): Promise<string> {
  const { runtime, transport, signal } = input;
  signal.throwIfAborted();
  const rendered = await transport(`${runtime.baseUrl}/apply-template`, {
    messages: input.messages,
    ...(input.addGenerationPrompt ? { add_generation_prompt: true } : {}),
    ...(input.chatTemplateKwargs === undefined ? {} : { chat_template_kwargs: input.chatTemplateKwargs }),
  }, runtime.timeoutMs, signal);
  signal.throwIfAborted();
  return z.string().min(1).parse(rendered.prompt);
}

export async function tokenizeDigestPrompt(input: {
  runtime: ActiveModelRuntime; transport: ModelTransport; prompt: string; signal: AbortSignal;
}): Promise<number> {
  const { runtime, transport, prompt, signal } = input;
  signal.throwIfAborted();
  const result = await transport(`${runtime.baseUrl}/tokenize`,
    { content: prompt, add_special: true, parse_special: true }, runtime.timeoutMs, signal);
  signal.throwIfAborted();
  return TokenizedPrompt.parse(result).tokens.length;
}

export async function countDigestPromptTokens(input: {
  runtime: ActiveModelRuntime; transport: ModelTransport; payload: Record<string, unknown>; signal: AbortSignal;
}): Promise<number> {
  const { runtime, transport, payload, signal } = input;
  const prompt = await renderDigestPrompt({
    runtime, transport, messages: payload.messages, chatTemplateKwargs: payload.chat_template_kwargs,
    addGenerationPrompt: true, signal,
  });
  return tokenizeDigestPrompt({ runtime, transport, prompt, signal });
}
