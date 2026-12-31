/** Which next questions does the model suggest about an answer, and which may the reader be offered? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { wholeSentences } from "./build-answer-prompt";
import { saysOnlyNotCovered, splitAnswer } from "./check-answer";
import { cleanLine } from "./clean-line";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { CheckedSentence, FollowUpStage } from "./declare-turn-trace";
import { namesAddress } from "./find-address";
import type { ChatMessage } from "./load-chat-model";
import type { Judges } from "./load-helper-models";
import { passageOf } from "./rank-candidates";
import { SPEAKS, spoken } from "./rewrite-query";
import type { AnswerModel, ChatTurnResult } from "./run-chat-turn";
import { contentStems, overlap, splitWords, stemWord, type Word } from "./split-words";

/** True after a news answer that says something; code's own sentences and small talk lead nowhere. */
export const offersFollowUps = (result: ChatTurnResult, settings: BrowserChatSettings) =>
  settings.follow_ups.max_questions > 0 && result.trace.outcome === "answered" && result.kind !== "chat"
    && !saysOnlyNotCovered(result.shown);

export function buildFollowUpMessages(question: string, answer: string, settings: BrowserChatSettings): ChatMessage[] {
  const { system, example, closing } = settings.follow_ups;
  const turn = (asked: string, answered: string) =>
    `Question: ${cleanLine(spoken(asked))}\nAnswer:\n${untrustedBlock(answered)}\n${closing}`;
  return [
    { role: "system", content: system },
    { role: "user", content: turn(example.question, example.answer) },
    { role: "assistant", content: example.reply },
    { role: "user", content: turn(question, answer) },
  ];
}

// The reader asks about the news, not about what the model was given.
const ASKS_THE_TEXT = /\bthe (?:article|story|stories|text|coverage|answer)\b/iu;

const readLines = (reply: string) => reply.split("\n")
  .map(line => cleanLine(line.replace(/\*\*|__|`|^\s*#+/gu, ""))
    .replace(/^(?:[-*\u2022]|\d{1,2}[.)])\s*/u, "")
    .replace(/^(?:follow[- ]?up|question|next)(?:\s*\d)?\s*:\s*/iu, "")
    .replace(/^["'\u201c]+|["'\u201d]+$/gu, ""))
  .filter(Boolean);

// "Cuban" in a suggestion is "Cuba" in the answer, and "tariff" is "tariffs".
function mentionedIn(known: readonly Word[]) {
  const stems = new Set(known.map(word => stemWord(word.text)));
  return (word: Word) => stems.has(stemWord(word.text)) || known.some(one =>
    Math.min(one.text.length, word.text.length) >= 4
    && (one.text.startsWith(word.text) || word.text.startsWith(one.text)));
}

/** Why a suggestion cannot be offered, judged from the words alone; null when it can. */
function guard(question: string, answer: string, settings: BrowserChatSettings) {
  const { question_words, lookup_openings, min_words, max_words, max_overlap } = settings.follow_ups;
  const stop = new Set(settings.stop_words);
  const mentioned = mentionedIn(splitWords(`${question} ${answer}`));
  const asked = contentStems(question, stop);
  return (line: string, offered: readonly string[]): string | null => {
    const words = splitWords(line);
    if (line.indexOf("?") !== line.length - 1) return "not one question";
    if (!question_words.includes(words[0]?.text ?? "")) return "does not ask";
    const opening = line.toLowerCase().replaceAll("\u2019", "'");
    if (lookup_openings.some(start => opening.startsWith(`${start} `))) return "only looks something up";
    // Quoted words are the answer's own phrases handed back.
    if (/["\u201c\u201d]/u.test(line)) return "quotes the answer";
    if (words.length < min_words || words.length > max_words) return "too short or too long";
    if (SPEAKS.test(line)) return "speaks to the reader";
    if (ASKS_THE_TEXT.test(line)) return "asks about the text";
    if (namesAddress(line)) return "names a web address";
    const named = words.slice(1).filter(word => /^\p{Lu}|\p{N}/u.test(word.written));
    if (named.some(word => !mentioned(word))) return "names something the answer does not";
    if (!words.some(word => !stop.has(word.text) && word.text.length > 2 && mentioned(word))) {
      return "off the subject";
    }
    const stems = contentStems(line, stop);
    if (overlap(stems, asked) >= max_overlap) return "repeats the question";
    if (offered.some(other => overlap(stems, contentStems(other, stop)) >= max_overlap)) {
      return "repeats another suggestion";
    }
    return null;
  };
}

/**
 * The model's two questions about what the check supported of the answer, kept only when code can stand
 * behind them: each asks, names only what the question or answer names, and finds a story that answers it.
 * Null when nothing in the answer was supported, so no model is asked.
 */
export async function suggestQuestions(
  { question, result, checks, charsMax }: {
    question: string; result: ChatTurnResult;
    /** The answer's check; null without a verifier, when the whole answer is read. */
    checks: readonly CheckedSentence[] | null;
    /** The summary characters the model read, so the reranker reads the same. */
    charsMax: number;
  },
  { model, judges, signal }: { model: AnswerModel; judges: Judges | null; signal?: AbortSignal },
  settings: BrowserChatSettings,
): Promise<FollowUpStage | null> {
  const { max_questions, answer_chars, output_tokens, prefill } = settings.follow_ups;
  // A question built on an unsupported claim would ask the reader to take it as fact.
  const said = checks ? checks.filter(one => one.verdict === "supported") : splitAnswer(result.shown);
  if (said.length === 0) return null;
  // As the reader saw it, without its story numbers, in whole sentences.
  const answer = wholeSentences(said.map(one => one.text).join(" "), answer_chars).join(" ");
  const { answer: reply, timings } = await model.reply(buildFollowUpMessages(question, answer, settings), {
    maxNewTokens: output_tokens, ...(prefill ? { prefill } : {}), ...(signal ? { signal } : {}),
  });
  const reasonAgainst = guard(question, answer, settings);
  const passages = result.stories.map(story => passageOf(story, charsMax));
  const questions: string[] = [];
  const rejected: FollowUpStage["rejected"] = [];
  for (const line of readLines(reply)) {
    let reason = questions.length >= max_questions ? "one too many" : reasonAgainst(line, questions);
    if (!reason && judges && passages.length > 0) {
      const scores = await judges.relevance(line, passages);
      if (Math.max(...scores) < settings.rerank.keep_logit) reason = "no story answers it";
    }
    if (reason) rejected.push({ text: line, reason });
    else questions.push(line);
  }
  return { reply, questions, rejected, timings };
}
