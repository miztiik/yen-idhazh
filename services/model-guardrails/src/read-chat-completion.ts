/** Read the answer, usage and first-token evidence from one chat completion. */
import { z } from "zod";

const TokenChoiceSchema = z.object({ token: z.string(), logprob: z.number().finite() });
const ChatCompletionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({
      content: z.string().nullable(),
      reasoning_content: z.string().nullish(),
    }),
    logprobs: z.unknown().optional(),
  })).min(1),
  usage: z.object({
    prompt_tokens: z.int().nonnegative(),
    completion_tokens: z.int().nonnegative(),
  }).optional(),
});
const FirstTokenSchema = z.object({
  content: z.array(z.object({ top_logprobs: z.array(z.unknown()) })).min(1),
});

export function readChatCompletion(raw: unknown) {
  const response = ChatCompletionSchema.parse(raw);
  const choice = response.choices[0]!;
  const probabilities = FirstTokenSchema.safeParse(choice.logprobs);
  return {
    content: choice.message.content ?? "",
    reasoningContent: choice.message.reasoning_content || null,
    promptTokens: response.usage?.prompt_tokens ?? null,
    completionTokens: response.usage?.completion_tokens ?? null,
    alternatives: probabilities.success ? probabilities.data.content[0]!.top_logprobs.flatMap(value => {
      const parsed = TokenChoiceSchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    }) : [],
  };
}
