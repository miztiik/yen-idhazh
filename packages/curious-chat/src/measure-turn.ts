/** Which RAGAS measures can one turn take in the reader's browser? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import type { Embed } from "./check-answer";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { CheckedSentence, Metrics } from "./declare-turn-trace";
import type { ChatMessage } from "./load-chat-model";
import type { AnswerModel } from "./run-chat-turn";
import { answerRelevancy, contextPrecision, faithfulness, harmonicMean } from "./score-rag-turn";

export interface TurnToMeasure {
  question: string;
  /** Every sentence the model wrote, checked. */
  sentences: readonly CheckedSentence[];
  /** Stories the model read, in prompt order. */
  stories: number;
  /** False when no verifier judged the claims, so support cannot be measured. */
  verified: boolean;
}

/**
 * Faithfulness and context precision come from the verifier's verdicts. Answer relevancy is the
 * similarity of the question to one the model writes from its own claims, so it is self-judged.
 */
export async function measureTurn(
  { question, sentences, stories, verified }: TurnToMeasure,
  { model, embed, settings, signal }: {
    model: AnswerModel; embed: Embed; settings: BrowserChatSettings; signal?: AbortSignal;
  },
): Promise<Metrics> {
  const claims = sentences.filter(sentence => sentence.claim);
  const supported = claims.filter(sentence => sentence.verdict === "supported");
  const contradicted = claims.some(sentence => sentence.verdict === "contradicted");
  const faithful = verified ? faithfulness(supported.length, claims.length) : null;
  const useful = Array.from({ length: stories }, (_, at) => supported.some(one => one.supporting.includes(at + 1)));
  let relevancy: number | null = null;
  let generated: string | null = null;
  let question_reply: string | null = null;
  if (claims.length > 0 && settings.metrics.answer_relevancy && !signal?.aborted) {
    const asked = (text: string) => ({ role: "user" as const, content: untrustedBlock(text) });
    const reply = await model.reply([
      { role: "system", content: settings.metrics.question_system },
      ...settings.metrics.question_examples.flatMap((example): ChatMessage[] => [
        asked(example.text), { role: "assistant", content: example.question },
      ]),
      asked(claims.map(sentence => sentence.text).join(" ")),
    ], { maxNewTokens: settings.metrics.question_tokens, ...(signal ? { signal } : {}) });
    question_reply = reply.answer;
    // A small model can echo its prompt instead; only a question is measured.
    generated = reply.answer.split("\n").map(line => line.trim()).find(line => line.includes("?")) ?? null;
    if (generated && !signal?.aborted) {
      const [theirs, written] = [await embed(question), await embed(generated)];
      relevancy = answerRelevancy([theirs.reduce((sum, value, at) => sum + value * written[at]!, 0)], false);
    }
  }
  return {
    faithfulness: faithful,
    context_precision: verified && claims.length > 0 ? contextPrecision(useful) : null,
    answer_relevancy: relevancy === null ? null : Math.min(1, relevancy),
    generated_question: generated,
    question_reply,
    contradicted,
    // A contradicted claim scores 0 whether or not relevancy could be measured.
    score: contradicted ? 0 : faithful === null || relevancy === null ? null
      : harmonicMean(faithful, Math.min(1, relevancy)),
  };
}