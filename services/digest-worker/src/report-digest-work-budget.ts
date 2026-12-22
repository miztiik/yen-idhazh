/** Report the article-free token budget of the native model requests. */
import { z } from "zod";
import { digestModelReplyLimit } from "./digest-model-exchange";
import type { DigestModelExchange } from "./digest-model-exchange";
import { tokenizeDigestPrompt } from "./count-digest-prompt-tokens";

const ModelContext = z.object({ default_generation_settings: z.object({ n_ctx: z.int().positive() }) });

export async function reportDigestWorkBudget(input: {
  exchange: DigestModelExchange; props: unknown; prompts: readonly string[];
  articleTokens: number; signal: AbortSignal;
}) {
  const { runtime, transport } = input.exchange;
  const { n_ctx } = ModelContext.parse(input.props).default_generation_settings;
  const variants = ["summary_only", "visual_plan"];
  const replyLimit = digestModelReplyLimit(input.exchange);
  for (const [index, prompt] of input.prompts.entries()) {
    const variant = variants[index];
    if (variant === undefined) throw new Error("Unknown Digest prompt budget variant");
    const tokens = await tokenizeDigestPrompt({ runtime, transport, prompt, signal: input.signal });
    const remaining = n_ctx - tokens - replyLimit;
    console.error(JSON.stringify({
      event: "digest_prompt_budget", variant, model: runtime.modelId,
      scaffold_input_tokens: tokens, reply_limit_tokens: replyLimit,
      context_window_tokens: n_ctx, remaining_article_tokens: remaining,
      nominal_article_tokens: input.articleTokens, nominal_article_fits: input.articleTokens <= remaining,
    }));
  }
}
