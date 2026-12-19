/** Report the article-free token budget of the native model requests. */
import { z } from "zod";
import { digestSummaryReplyLimit } from "./digest-model-exchange";
import type { DigestModelExchange } from "./digest-model-exchange";

const ModelContext = z.object({ default_generation_settings: z.object({ n_ctx: z.int().positive() }) });
const TokenizedPrompt = z.object({ tokens: z.array(z.int().nonnegative()).min(1) });

export async function reportDigestWorkBudget(input: {
  exchange: DigestModelExchange; props: unknown; prompts: readonly string[];
  articleTokens: number; signal: AbortSignal;
}) {
  const { runtime, transport, visuals } = input.exchange;
  const { n_ctx } = ModelContext.parse(input.props).default_generation_settings;
  const variants = [
    { id: "summary_only", replyLimit: digestSummaryReplyLimit(input.exchange) },
    { id: "visual_plan", replyLimit: visuals.max_output_tokens },
  ];
  for (const [index, prompt] of input.prompts.entries()) {
    const variant = variants[index];
    if (variant === undefined) throw new Error("Unknown Digest prompt budget variant");
    const { tokens } = TokenizedPrompt.parse(await transport(`${runtime.baseUrl}/tokenize`,
      { content: prompt, add_special: true, parse_special: true }, runtime.timeoutMs, input.signal));
    const remaining = n_ctx - tokens.length - variant.replyLimit;
    console.error(JSON.stringify({
      event: "digest_prompt_budget", variant: variant.id, model: runtime.modelId,
      scaffold_input_tokens: tokens.length, reply_limit_tokens: variant.replyLimit,
      context_window_tokens: n_ctx, remaining_article_tokens: remaining,
      nominal_article_tokens: input.articleTokens, nominal_article_fits: input.articleTokens <= remaining,
    }));
  }
}
