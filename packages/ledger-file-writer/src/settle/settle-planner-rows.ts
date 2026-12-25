/** Which planner rows survive one period, by the planner family's own settlement? */
import type { PlannerLedgerName } from "@idhazh/common-contracts";
import type { LedgerRowContract } from "../ledger-types";
import { PLANNER_ROW_KEYS, settlePlannerRows } from "../row-identity";

/** Planner files carry no row identity, so their rows are bare: each file's rows, oldest file first. */
export type PlannerSettleStrategy<Row extends object> = (files: readonly (readonly Row[])[]) => readonly Row[];

/** The business key `settlePlannerRows` settles a planner ledger by; a ledger without one is a defect in the declaration. */
export function plannerRowKey(ledger: PlannerLedgerName): readonly string[] {
  const key = PLANNER_ROW_KEYS[ledger];
  if (key === undefined) throw new Error(`${ledger} declares no planner settlement key`);
  return key;
}

/**
 * The planner family settles by its own rule, unchanged: no work-unit ranking, because every attempt is a fact; discovery
 * keeps the earliest first sight of an address; any other conflicting duplicate refuses. Rows are re-read through the
 * ledger's current contract afterwards, exactly as the planner maintenance does.
 */
export function settlePlannerRowsOf<Row extends object>(
  ledger: PlannerLedgerName, contract: LedgerRowContract<Row>,
): PlannerSettleStrategy<Row> {
  return files => settlePlannerRows(files.flat().map(row => Object.fromEntries(Object.entries(row))), ledger)
    .map(record => contract.schema.parse(record));
}
