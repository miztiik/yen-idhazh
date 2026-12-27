/** What of a model's reply is its answer rather than its reasoning? */

const OPEN = "<think>";
const CLOSE = "</think>";

/** True when the chat template ends the prompt inside a reasoning block, so the reply starts in it. */
export const promptOpensReasoning = (prompt: string) => prompt.trimEnd().endsWith(OPEN);

/**
 * The text after the reasoning. A block that never closes, as when a model runs out of room while
 * thinking, leaves no answer. A reply still being written holds back a half-written tag.
 */
export function readAnswer(written: string, opened: boolean): string {
  const closed = written.lastIndexOf(CLOSE);
  if (closed >= 0) return written.slice(closed + CLOSE.length).trimStart();
  if (opened) return "";
  const open = written.indexOf(OPEN);
  if (open >= 0) return written.slice(0, open).trimEnd();
  const tag = written.slice(written.lastIndexOf("<"));
  const halfWritten = tag.startsWith("<") && (OPEN.startsWith(tag) || CLOSE.startsWith(tag));
  return halfWritten ? written.slice(0, -tag.length) : written;
}
