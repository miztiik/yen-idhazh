/** What does one turn leave behind: its export record, and what a follow-up reads? */
import type { EarlierExchange } from "./build-answer-prompt";
import { supportedSentences } from "./check-answer";
import type { StoryRef } from "./count-headline-matches";
import type { ExportedTurn } from "./declare-chat-export";
import type { GatheredStories } from "./gather-stories";
import type { ChatTurnResult } from "./run-chat-turn";
import type { ChatTurn } from "./select-stories";

export type RememberedTurn = ChatTurn & EarlierExchange;

const NO_TIMINGS: ExportedTurn["timings"] = {
  first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null,
};
const keyOf = (story: StoryRef) => `${story.date}/${story.item_id}`;

/** The record grows with the turn: nothing gathered yet, then stories chosen, then an answer. */
export function recordTurn(
  question: string, gathered: GatheredStories | null, result: ChatTurnResult | null,
): ExportedTurn {
  const cited = new Set((result?.checked.cited ?? []).map(keyOf));
  return {
    question,
    kind: gathered?.plan.kind ?? "question",
    window: gathered?.plan.window ?? null,
    stories: (gathered?.stories ?? []).map(({ date, item_id, score }) =>
      ({ date, item_id, score, cited: cited.has(keyOf({ date, item_id })) })),
    prompt: result?.prompt ?? "",
    answer: result?.answer ?? "",
    memory_answer: null,
    flags: result?.checked.flags ?? [],
    timings: result?.timings ?? NO_TIMINGS,
    total_ms: null,
    feedback: null,
    error: null,
    model: null,
  };
}

/** Only sentences that passed every check are carried into a follow-up's prompt. */
export function rememberTurn(question: string, result: ChatTurnResult): RememberedTurn {
  return { question, cited: result.checked.cited, supported: supportedSentences(result.checked) };
}
