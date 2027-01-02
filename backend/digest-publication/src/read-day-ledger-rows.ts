/** Which settled evaluation and item-health rows belong to one UTC day? */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { readOperatorLedgerDays } from "./read-operator-ledger";
import type { OperatorLedgerWarning } from "./read-operator-ledger";

export type DayLedger = "summary-quality-evals" | "item-health";
type Warning = OperatorLedgerWarning & { ledger: DayLedger; date: string };
export type DayLedgerRead<T> = { rows: T[]; complete: boolean; warnings: Warning[] };

/** Reads only the two registered families, three named indexes and the requested day or its compact period. */
export async function readDayLedgerRows(
  input: { stateRoot: string; configRoot: string; date: string; ledger: "summary-quality-evals" },
): Promise<DayLedgerRead<EvalRow>>;
export async function readDayLedgerRows(
  input: { stateRoot: string; configRoot: string; date: string; ledger: "item-health" },
): Promise<DayLedgerRead<ItemHealthRow>>;
export async function readDayLedgerRows(
  input: { stateRoot: string; configRoot: string; date: string; ledger: DayLedger },
): Promise<DayLedgerRead<EvalRow | ItemHealthRow>> {
  const { ledger } = input;
  if (ledger !== "summary-quality-evals" && ledger !== "item-health") {
    throw new Error("unsupported day ledger");
  }
  const read = await readOperatorLedgerDays({
    stateRoot: input.stateRoot, configRoot: input.configRoot, ledger, dates: [input.date],
  });
  const warnings = read.warnings.map(warning => {
    const mapped: Warning = {
      ledger, date: warning.date ?? input.date, path: warning.path, kind: warning.kind,
      ...(warning.cell === undefined ? {} : { cell: warning.cell }),
    };
    writeEventLine({ event: "day-ledger-rows-read", ...mapped });
    return mapped;
  });
  return { rows: read.rows as (EvalRow | ItemHealthRow)[], complete: read.complete, warnings };
}
