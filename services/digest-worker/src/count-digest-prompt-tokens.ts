/** Render and count the exact messages sent to the model. */
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import type { GenerateModelCompletionRequest, RenderModelTemplateRequest } from "@idhazh/llama-serving/contracts";
import type { DigestServingClient } from "./read-digest-serving-model";

export async function renderDigestPrompt(input: {
  client: Pick<DigestServingClient, "render">;
  messages: RenderModelTemplateRequest["messages"];
  chatTemplateKwargs?: RenderModelTemplateRequest["chat_template_kwargs"]; signal: AbortSignal; addGenerationPrompt?: boolean;
}): Promise<string> {
  const { client, signal } = input;
  signal.throwIfAborted();
  const rendered = await client.render({
    messages: input.messages,
    ...(input.addGenerationPrompt ? { add_generation_prompt: true } : {}),
    ...(input.chatTemplateKwargs === undefined ? {} : { chat_template_kwargs: input.chatTemplateKwargs }),
  }, signal);
  signal.throwIfAborted();
  return rendered.prompt;
}

export async function tokenizeDigestPrompt(input: {
  client: Pick<DigestServingClient, "tokenize">; prompt: string; signal: AbortSignal;
}): Promise<number> {
  const { client, prompt, signal } = input;
  signal.throwIfAborted();
  const result = await client.tokenize({ content: prompt, add_special: true, parse_special: true }, signal);
  signal.throwIfAborted();
  if (result.tokens.length === 0) throw new ServingApiError("BAD_REPLY");
  return result.tokens.length;
}

export async function countDigestPromptTokens(input: {
  client: Pick<DigestServingClient, "render" | "tokenize">;
  payload: GenerateModelCompletionRequest; signal: AbortSignal;
}): Promise<number> {
  const { client, payload, signal } = input;
  const prompt = await renderDigestPrompt({
    client, messages: payload.messages, chatTemplateKwargs: payload.chat_template_kwargs,
    addGenerationPrompt: true, signal,
  });
  return tokenizeDigestPrompt({ client, prompt, signal });
}
