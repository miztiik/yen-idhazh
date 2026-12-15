/** Describe the judge's comparable reading without opening a model connection. */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { SimilarityConfig } from "./read-similarity-config";
import { VERDICT_JSON_SCHEMA } from "./read-chat-verdict";
import { VerdictSchema } from "./read-similarity-config";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import { shaText } from "./similarity-digests";

const REASK = "Do these two report on the exact same event? Return a JSON object with verdict YES, NO or UNCLEAR.";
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
  const answerBytes = Math.max(...VerdictSchema.options.map(verdict =>
    Buffer.byteLength(JSON.stringify({ verdict }, null, 2))));
  return { budget, grammar: canonicalSimilarityJson(VERDICT_JSON_SCHEMA, false),
    limit: budget + Buffer.byteLength(model.thinking_close) + answerBytes + 1 };
}

export function similarityReadingStamp(system: string, modelId: string, temperature: number, grammar?: string) {
  return {
    judge_model: modelId, judge_temperature: temperature,
    prompt_digest: shaText(`${system}\n${similarityUserTurn("", "")}`),
    grammar_digest: shaText(grammar ?? canonicalSimilarityJson(VERDICT_JSON_SCHEMA, false)),
    judge_policy_version: "2026-12-10",
  };
}
