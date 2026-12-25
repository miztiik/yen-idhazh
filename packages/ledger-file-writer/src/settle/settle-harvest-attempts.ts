/** Which harvest receipts survive when every attempt of a run is kept? */
import type { StoredLedgerRow } from "../ledger-types";
import { holdSameCells } from "./hold-same-cells";
import { refuseForeignLedgerRows } from "./refuse-foreign-ledger-rows";
import { SettleRefused } from "./settle-refused";
import type { DeclaredKey, SettleStrategy } from "./settled-rows";
import { spellKeyCells } from "./spell-key-cells";

/**
 * A corrected count must not inherit the unit ranking of the ledgers whose key is also (date, run_id): each attempt is
 * one outcome, and ranking could discard an earlier one. The same attempt filed twice is one receipt, so the first
 * stands; two different receipts for one date, run and attempt refuse. Key cells are the row's own `date`, `run_id`
 * and `attempt`, not the writer's.
 */
export function harvestAttempts<Row extends object>({ ledger, key }: DeclaredKey): SettleStrategy<Row> {
  return files => {
    refuseForeignLedgerRows(ledger, files);
    const kept = new Map<string, StoredLedgerRow<Row>>();
    for (const rows of files) {
      for (const held of rows) {
        const record = spellKeyCells(ledger, held.row, key);
        const slot = JSON.stringify(record);
        const incumbent = kept.get(slot);
        if (incumbent === undefined) kept.set(slot, held);
        else if (!holdSameCells(incumbent.row, held.row)) {
          throw new SettleRefused("conflicting-harvest-receipt", ledger, [`date/run/attempt ${record.join(",")}`]);
        }
      }
    }
    return { rows: [...kept.values()], droppedCells: [], unreadablePreferences: [] };
  };
}
