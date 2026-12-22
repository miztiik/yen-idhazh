/** Which host row stands for a record, and may the others be dropped without losing a reading? */
import type { StoredLedgerRow } from "../ledger-types";
import { hostRecordKey } from "./host-record-key";
import type { HostIdentityCells } from "./host-record-key";
import { listDroppedCells } from "./list-dropped-cells";
import { refuseDiscardedHostHistory } from "./refuse-discarded-host-history";
import { refuseForeignLedgerRows } from "./refuse-foreign-ledger-rows";
import type { DroppedCellNotice, DeclaredKey, SettleStrategy } from "./settled-rows";

type Rank = readonly [attempt: number, position: number];
type Ranked<Row extends object> = Readonly<{
  record: readonly string[]; slot: string; unit: string; rank: Rank; held: StoredLedgerRow<Row>;
}>;

/**
 * Port of `_settle_host_rows`. Work units rank per record, not per `unit_id`, so a keyed row from another task cannot
 * supersede this one even when an old file used a writer label that no longer suffices as a task key. Of the current rows
 * the first filed stands for its record. With `preserveHistory` every other row of the record, including those a later
 * attempt replaced, must leave no reading behind. A host row is kept as the original cells its file stored.
 */
export function hostRows<Row extends HostIdentityCells>({ ledger }: DeclaredKey): SettleStrategy<Row> {
  return (files, options) => {
    refuseForeignLedgerRows(ledger, files);
    const current = new Map<string, Rank>();
    const ranked: Ranked<Row>[] = [];
    files.forEach((rows, position) => {
      for (const held of rows) {
        const record = hostRecordKey(held.row);
        const unit = JSON.stringify([...record, held.identity.unit_id]);
        const rank: Rank = [held.identity.attempt, position];
        const best = current.get(unit);
        if (best === undefined || rank[0] > best[0] || (rank[0] === best[0] && rank[1] > best[1])) current.set(unit, rank);
        ranked.push({ record, slot: JSON.stringify(record), unit, rank, held });
      }
    });
    const kept = new Map<string, StoredLedgerRow<Row>>();
    for (const { slot, unit, rank, held } of ranked) {
      const best = current.get(unit);
      if (best?.[0] === rank[0] && best[1] === rank[1] && !kept.has(slot)) kept.set(slot, held);
    }
    const droppedCells: DroppedCellNotice[] = [];
    for (const { record, slot, held: dropped } of ranked) {
      const winner = kept.get(slot);
      if (winner === undefined || winner === dropped) continue;
      if (options?.preserveHistory === true) refuseDiscardedHostHistory(dropped.row, winner.row);
      for (const cell of listDroppedCells(winner.row, dropped.row)) droppedCells.push({ key: record, cell });
    }
    return { rows: [...kept.values()], droppedCells, unreadablePreferences: [] };
  };
}
