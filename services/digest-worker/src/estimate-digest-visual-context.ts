/** Estimate the context needed by a chart request before it is sent. */
import { wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";

// Historical tokenizer readings from backend/idhazh/measured.py, not live prompt counts.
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
