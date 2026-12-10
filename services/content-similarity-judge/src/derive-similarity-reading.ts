/** Describe the judge's comparable reading without opening a model connection. */
import { untrustedBlock } from "@idhazh/model-guardrails/sanitize";
import type { SimilarityConfig } from "./read-similarity-config";
import { REPLIES, VERDICT_GRAMMAR } from "./read-chat-verdict";
import { shaText } from "./similarity-digests";

const REASK = "Do these two report on the exact same event? Answer YES, NO or UNCLEAR.";
export const similarityUserTurn = (left: string, right: string) =>
  `First:\n${untrustedBlock(left)}\n\nSecond:\n${untrustedBlock(right)}\n\n${REASK}`;

export function similarityBoundedReading(
  model: SimilarityConfig["model"], tuning: SimilarityConfig["judge"]["bounded_thinking"],
) {
  const { max_reasoning_tokens: budget } = tuning;
  if (model.thinking_close === null || model.reasoning_delimiters === null || model.thinking_kwarg === null) {
    throw new Error("Similarity requires the selected thinking preset");
  }
  const [, close] = model.reasoning_delimiters;
  const closer = model.thinking_close.indexOf(close);
  const framing = model.thinking_close.slice(closer + close.length);
  if (closer < 0 || model.thinking_close.slice(0, closer).trim() || framing.trim()
    || /[^\x00-\x7f]/.test(framing)) {
    throw new Error("Similarity closing frame does not match the selected decoder");
  }
  // ASCII bytes bound answer and closing-frame tokens without depending on tokenizer IDs.
  return { budget, grammar: VERDICT_GRAMMAR,
    limit: budget + Buffer.byteLength(model.thinking_close) + Math.max(...REPLIES.map(reply => reply.length)) + 1 };
}

export function similarityReadingStamp(system: string, modelId: string, temperature: number, grammar?: string) {
  return {
    judge_model: modelId, judge_temperature: temperature,
    prompt_digest: shaText(`${system}\n${similarityUserTurn("", "")}`),
    grammar_digest: shaText(grammar ?? VERDICT_GRAMMAR),
    judge_policy_version: "2026-12-10",
  };
}
