/** Report the article-free token budget of the native model requests. */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { digestModelReplyLimit } from "./digest-model-exchange";
import type { DigestModelExchange } from "./digest-model-exchange";
import { tokenizeDigestPrompt } from "./count-digest-prompt-tokens";

export async function reportDigestWorkBudget(input: {
  exchange: DigestModelExchange; windowTokens: number; prompts: readonly string[];
  articleTokens: number; signal: AbortSignal;
}) {
  const { runtime, client } = input.exchange;
  const n_ctx = input.windowTokens;
  const variants = ["summary_only", "visual_plan"];
  const replyLimit = digestModelReplyLimit(input.exchange);
  for (const [index, prompt] of input.prompts.entries()) {
    const variant = variants[index];
    if (variant === undefined) throw new Error("Unknown Digest prompt budget variant");
    const tokens = await tokenizeDigestPrompt({ client, prompt, signal: input.signal });
    const remaining = n_ctx - tokens - replyLimit;
    writeEventLine({
      event: "digest_prompt_budget", variant, model: runtime.modelId,
      scaffold_input_tokens: tokens, reply_limit_tokens: replyLimit,
      context_window_tokens: n_ctx, remaining_article_tokens: remaining,
      nominal_article_tokens: input.articleTokens, nominal_article_fits: input.articleTokens <= remaining,
    });
  }
}
