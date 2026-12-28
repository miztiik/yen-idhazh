/** What does the line under an answer say about how it was made? */
import type { LadderStep } from "./declare-chat-config";
import type { ExportedTurn } from "./declare-chat-export";

export interface RunDescription {
  /** The model that wrote the answer, as a reader knows it; null when code wrote it. */
  model: string | null;
  /** What was measured, on a line that wraps only between facts. */
  facts: string;
}

type Timings = ExportedTurn["timings"];

// A line wraps only after a dot: spaces inside a fact do not break, and no line starts with a dot.
const unbroken = (fact: string) => fact.replaceAll(" ", "\u00a0");
const joinFacts = (facts: (string | null)[]) =>
  facts.filter(fact => fact !== null).map(unbroken).join("\u00a0\u00b7 ");
const seconds = (ms: number) => `${ms < 10_000 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000)} s`;
const count = (tokens: number) => tokens.toLocaleString("en-GB");
// The rewrite call adds to a count the answer call measured, and never stands for it alone.
const both = (answer: number | null, rewrite: number | null | undefined) =>
  answer === null ? null : answer + (rewrite ?? 0);

function describeTokens(answer: Timings, rewrite: Timings | null): string {
  const read = both(answer.prefill_tokens, rewrite?.prefill_tokens);
  const written = both(answer.decode_tokens, rewrite?.decode_tokens);
  if (read !== null && written !== null) {
    return `${count(read + written)} tokens (${count(read)} in, ${count(written)} out)`;
  }
  if (read !== null) return `${count(read)} tokens in`;
  return written === null ? "tokens not counted" : `${count(written)} tokens out`;
}

/** A part not measured is left out; `rewrite` is the search query's call, when one was made. */
export function describeAnswerRun(
  model: Pick<LadderStep, "name" | "device"> | null, timings: Timings, totalMs: number | null,
  rewrite: Timings | null = null,
): RunDescription {
  const total = totalMs === null ? null : seconds(totalMs);
  if (!model) return { model: null, facts: joinFacts(["No model needed", total]) };
  const { first_word_ms: firstWord, decode_tps: speed } = timings;
  return {
    model: unbroken(model.device === "wasm" ? `${model.name} on processor` : model.name),
    facts: joinFacts([
      total === null ? null : `${total} total`,
      describeTokens(timings, rewrite),
      speed === null ? null : `${speed < 10 ? speed.toFixed(1) : Math.round(speed)} tokens/s`,
      firstWord === null ? null : `first word after ${seconds(firstWord)}`,
    ]),
  };
}
