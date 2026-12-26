/** What does the line under an answer say about how it was made? */
import type { ExportedTurn } from "./declare-chat-export";

const seconds = (ms: number) => `${ms < 10_000 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000)} s`;

/** Model, time to first token, writing speed and total time; a part not measured is left out. */
export function describeAnswerRun(
  model: string | null, { first_word_ms, decode_tps }: ExportedTurn["timings"], totalMs: number | null,
): string {
  return [
    model ?? "no model",
    first_word_ms === null ? null : `TTFT ${seconds(first_word_ms)}`,
    decode_tps === null ? null : `${decode_tps < 10 ? decode_tps.toFixed(1) : Math.round(decode_tps)} tok/s`,
    totalMs === null ? null : seconds(totalMs),
  ].filter(Boolean).join(" \u00b7 ");
}
