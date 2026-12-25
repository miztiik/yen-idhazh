/** Which settled evaluation and item-health rows belong to one UTC day? */
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { readOperatorLedgerDays } from "./read-operator-ledger";

export type DayMetricsLedger = "summary-quality-evals" | "item-health";
type Warning = {
  ledger: DayMetricsLedger; date: string; path: string;
  kind: "index" | "index-missing" | "raw" | "compact" | "lost" | "settled-cell";
  cell?: string;
};
export type DayMetricsLedgerRead<T> = { rows: T[]; complete: boolean; warnings: Warning[] };

/** Reads only the two registered families, three named indexes and the requested day or its compact period. */
export async function readDayMetricsLedger(
  input: { stateRoot: string; configRoot: string; date: string; ledger: "summary-quality-evals" },
): Promise<DayMetricsLedgerRead<EvalRow>>;
export async function readDayMetricsLedger(
  input: { stateRoot: string; configRoot: string; date: string; ledger: "item-health" },
): Promise<DayMetricsLedgerRead<ItemHealthRow>>;
export async function readDayMetricsLedger(
  input: { stateRoot: string; configRoot: string; date: string; ledger: DayMetricsLedger },
): Promise<DayMetricsLedgerRead<EvalRow | ItemHealthRow>> {
  const { ledger } = input;
  if (ledger !== "summary-quality-evals" && ledger !== "item-health") {
    throw new Error("unsupported day-metrics ledger");
  }
  const read = await readOperatorLedgerDays({
    stateRoot: input.stateRoot, configRoot: input.configRoot, ledger, dates: [input.date],
  });
  const warnings = read.warnings.map(warning => {
    const mapped: Warning = {
      ledger, date: warning.date ?? input.date, path: warning.path, kind: warning.kind,
      ...(warning.cell === undefined ? {} : { cell: warning.cell }),
    };
    process.stderr.write(`${JSON.stringify({ event: "day-metrics-ledger-read", ...mapped })}\n`);
    return mapped;
  });
  return { rows: read.rows as (EvalRow | ItemHealthRow)[], complete: read.complete, warnings };
}
