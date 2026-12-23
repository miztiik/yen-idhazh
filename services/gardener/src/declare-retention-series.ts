/** Which tasks keep several series of one tree family, and which ledger does each series delete from? */
import type { LedgerName } from "./declare-task-function";

// The series kept one row at a time, which every task that keeps series has: its own `window` must equal it.
export const FULL_GRAIN_SERIES = "full-grain";
const AGGREGATE_SERIES = "aggregate";

export type SeriesKeeper = Readonly<{
  // Each series the task keeps, and the ledger whose rows it deletes; null for a series of outputs.
  series: Readonly<Record<string, LedgerName | null>>;
  // The summary series, which must outlive the full-grain series or a month goes before it is summarised.
  summary: string;
}>;

export const SERIES_KEEPERS: Readonly<Record<string, SeriesKeeper>> = {
  "telemetry-aggregate": { series: { [FULL_GRAIN_SERIES]: "item-health", [AGGREGATE_SERIES]: null }, summary: AGGREGATE_SERIES },
};
