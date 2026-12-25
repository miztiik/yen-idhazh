/** Builds the stored rows a settlement reads, as literals, so a test states every fact it relies on. */
import type { RowIdentity } from "@idhazh/common-contracts";
import type { StoredLedgerRow } from "../src/ledger-types";

export const DAY = "2026-12-01";

/** Two work units are two writers; one unit with two attempts is a re-run. */
export const unitId = (n: number): string => `00000000-0000-5000-8000-${String(n).padStart(12, "0")}`;

type Facts = Readonly<{
  unit: number;
  attempt?: number;
  covers?: string;
  job?: string | null;
  pipeline?: string | null;
  task?: string | null;
}>;

export function held<Row extends object>(
  ledger: RowIdentity["ledger"], row: Row, facts: Facts,
): StoredLedgerRow<Row> {
  const { unit, attempt = 1, covers = DAY, job = "assemble", pipeline = null, task = null } = facts;
  return {
    identity: {
      ledger, covers, run_id: `${covers}-1`, attempt, job, pipeline_name: pipeline, task_name: task, shard: 0,
      unit_id: unitId(unit),
    },
    row,
  };
}

/** Each test names its rows by a `mark` cell, so what survived reads as a list of names. */
export const marksOf = (rows: readonly StoredLedgerRow<object>[]): unknown[] =>
  rows.map(({ row }) => (row as Readonly<Record<string, unknown>>).mark);
