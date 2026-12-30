/** What does one turn leave behind: its export record, and what a follow-up reads? */
import { topicWords } from "./classify-question";
import type { StoryRef } from "./count-headline-matches";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { ExportedTurn } from "./declare-chat-export";
import { readDateWords } from "./parse-time-window";
import type { ChatTurnResult } from "./run-chat-turn";
import type { ChatTurn } from "./select-stories";

/** A follow-up's rewrite reads the title of the first story the previous answer cited. */
export type RememberedTurn = ChatTurn & {
  title: string | null;
  /** The reader's questions a follow-up carries, oldest first; `question` is them joined. */
  asked: readonly string[];
};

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

/** The first question names the subject; the last two that name a topic or a date carry where it went. */
function carried(asked: readonly string[], settings: BrowserChatSettings): string[] {
  const [first = "", ...rest] = asked;
  const naming = rest.filter(one => topicWords(one, settings).length > 0 || readDateWords(one).periods.length > 0);
  return [first, ...naming.slice(-2)];
}

/**
 * What the next follow-up reads. A follow-up carries the questions it pointed back to, and, when it
 * cited nothing, the stories cited before, so the next one still has its subject. Chat keeps the
 * earlier turn. Only the reader's words are kept: a model's rewrite may echo a story's title.
 */
export function rememberTurn(
  question: string, result: AnsweredTurn, earlier: RememberedTurn | null, settings: BrowserChatSettings,
): RememberedTurn | null {
  if (result.kind === "chat") return earlier;
  const followed = result.kind === "follow_up" ? earlier : null;
  const asked = followed ? carried([...followed.asked, question], settings) : [question];
  const kept = { question: asked.join(" "), asked };
  const first = result.cited[0];
  if (!first && followed) return { ...followed, ...kept };
  const title = first && result.stories.find(story => keyOf(story) === keyOf(first))?.title;
  return { ...kept, cited: result.cited, title: title ?? null };
}
