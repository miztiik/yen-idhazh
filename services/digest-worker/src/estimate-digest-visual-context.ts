/** Estimate the context needed by a chart request before it is sent. */
import { wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";

// Ceilings read with /tokenize on Qwen3.5 9B Q4_K_M, 2026-09-13, on a longer prompt than
// this call sends: the prompt before any article or table (a seven-word article, empty
// menu), and article tokens a word on the densest of eight cap-length builds. Read both
// again when the prompts, turn markers or weights change.
const DIGEST_PROMPT_SCAFFOLD_TOKENS = 2167;
const DIGEST_PROMPT_BODY_TOKENS_PER_WORD = 2.2285;

export function estimateDigestVisualContext(input: {
  articleTokens: number;
  summaryPromptTokens: number;
  addendumBytes: number;
  replyLimit: number;
}): number {
  const words = wordsAtTokenCap(input.articleTokens);
  const estimatedSummary = DIGEST_PROMPT_SCAFFOLD_TOKENS + Math.trunc(words * DIGEST_PROMPT_BODY_TOKENS_PER_WORD);
  return Math.max(estimatedSummary, input.summaryPromptTokens) + input.addendumBytes + input.replyLimit;
}
