/** Which full-size whitespace word ranges cover a source text with an anchored final window? */
import { createErrorDetail } from "./declare-faithfulness-evaluation";
import type { ErrorDetail } from "./declare-faithfulness-evaluation";

export interface WordWindow {
  readonly index: number;
  readonly start_word: number;
  readonly end_word: number;
  readonly text: string;
}

export class FaithfulnessEvaluationFailure extends Error {
  constructor(readonly detail: ErrorDetail) {
    super(detail.code);
    this.name = "FaithfulnessEvaluationFailure";
  }
}

export function planFaithfulnessWindows(
  text: string,
  size: number,
  overlap: number,
  maxWindows: number,
): readonly WordWindow[] {
  if (
    !Number.isSafeInteger(size)
    || !Number.isSafeInteger(overlap)
    || overlap < 0
    || overlap >= size
  ) {
    throw new FaithfulnessEvaluationFailure(
      createErrorDetail("INVALID_REQUEST", "request", { field: "chunk_overlap_words" }),
    );
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new FaithfulnessEvaluationFailure(
      createErrorDetail("INVALID_REQUEST", "request", { field: "source_text" }),
    );
  }
  const words = trimmed.split(/\s+/u);
  const count = words.length;
  if (count <= size) {
    return [{ index: 0, start_word: 0, end_word: count, text }];
  }
  const step = size - overlap;
  const lastStart = count - size;
  const regularCount = Math.floor(lastStart / step) + 1;
  const plannedCount = regularCount + (lastStart % step !== 0 ? 1 : 0);
  if (plannedCount > maxWindows) {
    throw new FaithfulnessEvaluationFailure(
      createErrorDetail("WINDOW_LIMIT_EXCEEDED", "request"),
    );
  }
  const starts: number[] = [];
  for (let start = 0; start <= lastStart; start += step) {
    starts.push(start);
  }
  if (starts[starts.length - 1] !== lastStart) {
    starts.push(lastStart);
  }
  return starts.map((start, index) => ({
    index,
    start_word: start,
    end_word: start + size,
    text: words.slice(start, start + size).join(" "),
  }));
}
