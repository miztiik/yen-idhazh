/** Describe the judge's comparable reading without opening a model connection. */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { SimilarityConfig } from "./read-similarity-config";
import { verdictJsonSchema } from "./read-chat-verdict";
import type { ExplanationKnobs } from "./declare-similarity-settings";
import { CHAT_JUDGE_POLICY_VERSION, EXPLANATION_JUDGE_POLICY_VERSION } from "@idhazh/common-contracts";
import { VerdictSchema } from "./read-similarity-config";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import { shaText } from "./similarity-digests";

const REASK = "Do these two report on the exact same event? Return a JSON object with verdict YES, NO or UNCLEAR.";
export const similarityUserTurn = (left: string, right: string) =>
  `First:\n${untrustedBlock(left)}\n\nSecond:\n${untrustedBlock(right)}\n\n${REASK}`;

export function similarityBoundedReading(
  model: Pick<SimilarityConfig["model"], "thinking_close" | "reasoning_delimiters">, budget: number,
  explanation?: ExplanationKnobs,
) {
  if (model.thinking_close === null) {
    throw new Error("Similarity requires the selected thinking preset");
  }
  // A preset without an inline delimiter pair closes thought with thinking_close itself.
  const close = model.reasoning_delimiters?.[1] ?? model.thinking_close;
  const closer = model.thinking_close.indexOf(close);
  const framing = model.thinking_close.slice(closer + close.length);
  if (closer < 0 || model.thinking_close.slice(0, closer).trim() || framing.trim()
    || /[^\x00-\x7f]/.test(framing)) {
    throw new Error("Similarity closing frame does not match the selected decoder");
  }
  const answerBytes = Math.max(...VerdictSchema.options.map(verdict =>
    Buffer.byteLength(JSON.stringify({ verdict }, null, 2))));
  return { budget, grammar: canonicalSimilarityJson(verdictJsonSchema(explanation), false),
    limit: budget + Buffer.byteLength(model.thinking_close) + answerBytes + 1 + explanationAnswerBytes(explanation) };
}

/** Reserve the worst-case JSON unicode escape bytes, plus the added formatted field. */
export function explanationAnswerBytes(explanation?: ExplanationKnobs) {
  return explanation?.enabled
    ? 6 * explanation.max_chars
      + Buffer.byteLength(JSON.stringify({ verdict: "UNCLEAR", reason: "" }, null, 2))
      - Buffer.byteLength(JSON.stringify({ verdict: "UNCLEAR" }, null, 2))
    : 0;
}

export function similarityReadingStamp(
  system: string, modelId: string, temperature: number, grammar?: string, explanation?: ExplanationKnobs,
) {
  return {
    judge_model: modelId, judge_temperature: temperature,
    prompt_digest: shaText(`${system}\n${similarityUserTurn("", "")}`),
    grammar_digest: shaText(grammar ?? canonicalSimilarityJson(verdictJsonSchema(explanation), false)),
    judge_policy_version: explanation?.enabled ? EXPLANATION_JUDGE_POLICY_VERSION : CHAT_JUDGE_POLICY_VERSION,
  };
}
