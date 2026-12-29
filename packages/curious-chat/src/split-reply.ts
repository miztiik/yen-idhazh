/** Which part of a model's reply is its reasoning, and which its answer? */

/** The text a model writes before and after its reasoning. */
export interface ReasoningMarkers {
  open: string;
  close: string;
}
export const THINK_TAGS: ReasoningMarkers = { open: "<think>", close: "</think>" };

export interface SplitReply {
  /** Null when the model wrote none. */
  reasoning: string | null;
  answer: string;
}

/** True when the chat template ends the prompt inside a reasoning block, so the reply starts in it. */
export const promptOpensReasoning = (prompt: string, { open }: ReasoningMarkers = THINK_TAGS) =>
  prompt.trimEnd().endsWith(open);

/**
 * The answer is the text after the reasoning. A block that never closes, as when a model runs out of
 * room while thinking, leaves none. A reply still being written holds back a half-written marker.
 */
export function splitReply(written: string, opened: boolean, { open, close }: ReasoningMarkers = THINK_TAGS): SplitReply {
  const thought = (text: string) => text.replace(open, "").trim() || null;
  const closed = written.lastIndexOf(close);
  if (closed >= 0) {
    return { reasoning: thought(written.slice(0, closed)), answer: written.slice(closed + close.length).trimStart() };
  }
  const tag = written.slice(written.lastIndexOf("<"));
  const halfWritten = tag.startsWith("<") && (open.startsWith(tag) || close.startsWith(tag));
  const whole = halfWritten ? written.slice(0, -tag.length) : written;
  if (opened) return { reasoning: thought(whole), answer: "" };
  const start = whole.indexOf(open);
  if (start >= 0) return { reasoning: thought(whole.slice(start)), answer: whole.slice(0, start).trimEnd() };
  return { reasoning: null, answer: whole };
}
