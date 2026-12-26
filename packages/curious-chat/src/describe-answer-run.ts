/** What do the lines under an answer say about how it was made? */
import type { LadderStep } from "./declare-chat-config";
import type { ExportedTurn } from "./declare-chat-export";

export interface RunDescription {
  /** The model that wrote the answer, as a reader knows it; null when code wrote it. */
  model: string | null;
  /** The rest of the first line. */
  first: string;
  /** Empty when nothing on the second line was measured. */
  second: string;
}

// A line wraps only after a dot: spaces inside a fact do not break, and no line starts with a dot.
const unbroken = (fact: string) => fact.replaceAll(" ", "\u00a0");
const joinFacts = (facts: (string | null)[]) =>
  facts.filter(fact => fact !== null).map(unbroken).join("\u00a0\u00b7 ");
const seconds = (ms: number) => `${ms < 10_000 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000)} s`;
const count = (tokens: number) => tokens.toLocaleString("en-GB");

function describeTokens({ prefill_tokens: read, decode_tokens: written }: ExportedTurn["timings"]): string {
  if (read !== null && written !== null) return `${count(read)} tokens in, ${count(written)} out`;
  if (read !== null) return `${count(read)} tokens in`;
  return written === null ? "tokens not counted" : `${count(written)} tokens out`;
}

/** A part not measured is left out; `totalMs` is null for a call not timed as a whole. */
export function describeAnswerRun(
  model: Pick<LadderStep, "name" | "device"> | null, timings: ExportedTurn["timings"], totalMs: number | null,
): RunDescription {
  const total = totalMs === null ? null : seconds(totalMs);
  if (!model) return { model: null, first: joinFacts(["No model needed", total]), second: "" };
  const { first_word_ms: firstWord, decode_tps: speed } = timings;
  return {
    model: unbroken(model.device === "wasm" ? `${model.name} on processor` : model.name),
    first: unbroken(describeTokens(timings)),
    second: joinFacts([
      firstWord === null ? null : `first word after ${seconds(firstWord)}`,
      speed === null ? null : `${speed < 10 ? speed.toFixed(1) : Math.round(speed)} tokens/s`,
      total === null ? null : `${total} total`,
    ]),
  };
}

