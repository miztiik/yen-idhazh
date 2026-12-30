/** How well do a shown answer's stories support it, and how close does it stay to the question? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { writeStoryText, type PromptStory } from "./build-answer-prompt";
import { checkAnswer, type CheckedAnswer, type Embed } from "./check-answer";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { Metrics } from "./declare-turn-trace";
import type { Judges } from "./load-helper-models";
import type { AnswerModel } from "./run-chat-turn";
import { answerRelevancy, contextPrecision, faithfulness, harmonicMean } from "./score-rag-turn";

export interface TurnToMeasure {
  question: string;
  /** What the reader saw, with its citations. */
  shown: string;
  /** Stories the model read, in prompt order. */
  stories: readonly PromptStory[];
}

/**
 * Faithfulness and context precision come from the verifier's verdicts. Answer relevancy is the
 * similarity of the question to one the model writes from its own claims, so it is self-judged.
 * Nothing here changes what the reader sees.
 */
export async function measureTurn(
  { question, shown, stories }: TurnToMeasure,
  { model, embed, judges, settings, charsMax, signal, onChecked }: {
    model: AnswerModel; embed: Embed; judges: Judges | null; settings: BrowserChatSettings;
    /** The summary characters the model read, so the verifier reads the same. */
    charsMax: number; signal?: AbortSignal;
    /** The verdicts, before the slower relevancy call. */
    onChecked?: (checked: CheckedAnswer) => void;
  },
): Promise<{ checked: CheckedAnswer; metrics: Metrics }> {
  const citable = stories.map(story =>
    ({ date: story.date, item_id: story.item_id, title: story.title, text: writeStoryText(story, charsMax) }));
  const checked = await checkAnswer(shown, citable, { judges, settings: settings.verify, stop: new Set(settings.stop_words) });
  onChecked?.(checked);
  const claims = checked.sentences.filter(sentence => sentence.claim);
  const supported = claims.filter(sentence => sentence.verdict === "supported");
  const contradicted = claims.some(sentence => sentence.verdict === "contradicted");
  const faithful = judges ? faithfulness(supported.length, claims.length) : null;
  const useful = stories.map((_, at) => supported.some(one => one.supporting.includes(at + 1)));
  let relevancy: number | null = null;
  let generated: string | null = null;
  let question_reply: string | null = null;
  let question_timings: Metrics["question_timings"] = null;
  if (claims.length > 0 && settings.metrics.answer_relevancy && !signal?.aborted) {
    const reply = await model.reply([
      { role: "system", content: settings.metrics.question_system },
      { role: "user", content: untrustedBlock(claims.map(sentence => sentence.text).join(" ")) },
    ], { maxNewTokens: settings.metrics.question_tokens, ...(signal ? { signal } : {}) });
    question_reply = reply.answer;
    question_timings = reply.timings;
    // A small model can echo its prompt instead; only a question is measured.
    generated = reply.answer.split("\n").map(line => line.trim()).find(line => line.includes("?")) ?? null;
    if (generated && !signal?.aborted) {
      const [asked, written] = [await embed(question), await embed(generated)];
      relevancy = answerRelevancy([asked.reduce((sum, value, at) => sum + value * written[at]!, 0)], false);
    }
  }
  const metrics: Metrics = {
    faithfulness: faithful,
    context_precision: judges && claims.length > 0 ? contextPrecision(useful) : null,
    answer_relevancy: relevancy === null ? null : Math.min(1, relevancy),
    generated_question: generated,
    question_reply,
    question_timings,
    contradicted,
    // A contradicted claim scores 0 whether or not relevancy could be measured.
    score: contradicted ? 0 : faithful === null || relevancy === null ? null
      : harmonicMean(faithful, Math.min(1, relevancy)),
  };
  return { checked, metrics };
}
