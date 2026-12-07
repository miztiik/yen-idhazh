/** Describe the judge's comparable reading without opening a model connection. */
import { untrustedBlock } from "@idhazh/model-guardrails/sanitize";
import type { SimilarityConfig } from "./read-similarity-config";
import { boundedEnvelope, WORD_GRAMMAR } from "./read-native-verdict";
import { shaText } from "./similarity-digests";

const REASK = "Do these two report on the exact same event? Answer YES, NO or UNCLEAR.";
export const similarityUserTurn = (left: string, right: string) =>
  `First:\n${untrustedBlock(left)}\n\nSecond:\n${untrustedBlock(right)}\n\n${REASK}`;

export function similarityBoundedReading(
  model: SimilarityConfig["model"], tuning: SimilarityConfig["judge"]["bounded_thinking"],
) {
  const { end_token_ids: end, max_reasoning_tokens: budget } = tuning;
  if (model.thinking_close === null || model.reasoning_delimiters === null || model.thinking_kwarg === null) {
    throw new Error("Similarity requires the selected thinking preset and closing tokens");
  }
  const [open, close] = model.reasoning_delimiters;
  const closer = model.thinking_close.indexOf(close);
  const framing = model.thinking_close.slice(closer + close.length);
  if (closer < 0 || model.thinking_close.slice(0, closer).trim() || framing.trim()
    || /[^\x00-\x7f]/.test(framing) || Boolean(framing) !== (end.length > 1)) {
    throw new Error("Similarity closing frame does not match the selected decoder");
  }
  return { open, close, envelope: boundedEnvelope(budget, end, close + framing) };
}

export function similarityReadingStamp(system: string, modelId: string, temperature: number, grammar?: string) {
  return {
    judge_model: modelId, judge_temperature: temperature,
    prompt_digest: shaText(`${system}\n${similarityUserTurn("", "")}`),
    grammar_digest: shaText(grammar ?? `root ::= ${WORD_GRAMMAR}`),
    judge_policy_version: grammar === undefined ? "2026-11-05" : "2026-11-30",
  };
}
