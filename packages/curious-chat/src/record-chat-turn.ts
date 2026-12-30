/** What does one turn leave behind: its export record, and what a follow-up reads? */
import type { StoryRef } from "./count-headline-matches";
import type { ExportedTurn } from "./declare-chat-export";
import type { ChatTurnResult } from "./run-chat-turn";
import type { ChatTurn } from "./select-stories";

/** A follow-up's rewrite reads the title of the first story the previous answer cited. */
export type RememberedTurn = ChatTurn & { title: string | null };

const NO_TIMINGS: ExportedTurn["timings"] = {
  first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null,
};
const keyOf = (story: StoryRef) => `${story.date}/${story.item_id}`;

/** A turn's record: the question alone until its result is in; the check fills its flags and trace later. */export function recordTurn(question: string, result: ChatTurnResult | null): ExportedTurn {
  const cited = new Set((result?.cited ?? []).map(keyOf));
  return {
    question,
    kind: result?.kind ?? "question",
    window: result?.window ?? null,
    stories: (result?.stories ?? []).map(({ date, item_id, score }) =>
      ({ date, item_id, score, cited: cited.has(keyOf({ date, item_id })) })),
    prompt: result?.prompt ?? "",
    answer: result?.answer ?? "",
    reasoning: result?.reasoning ?? null,
    memory_answer: null,
    flags: [],
    timings: result?.timings ?? NO_TIMINGS,
    total_ms: null,
    feedback: null,
    error: null,
    model: null,
    trace: result?.trace ?? null,
  };
}

/** What `rememberTurn` reads of an answer, so the evaluation can replay a case's earlier turns. */
export type AnsweredTurn = Pick<ChatTurnResult, "kind" | "cited"> & {
  stories: readonly (StoryRef & { title: string })[];
};

/**
 * What the next follow-up reads. A follow-up keeps the words it pointed back to, and, when it cited
 * nothing, the stories cited before, so the next one still has its subject. Chat keeps the earlier
 * turn. Only the reader's words are kept: a model's rewrite may echo a story's title.
 */
export function rememberTurn(
  question: string, result: AnsweredTurn, earlier: RememberedTurn | null,
): RememberedTurn | null {
  if (result.kind === "chat") return earlier;
  const followed = result.kind === "follow_up" ? earlier : null;
  const asked = followed ? `${followed.question} ${question}` : question;
  const first = result.cited[0];
  if (!first && followed) return { ...followed, question: asked };
  const title = first && result.stories.find(story => keyOf(story) === keyOf(first))?.title;
  return { question: asked, cited: result.cited, title: title ?? null };
}
