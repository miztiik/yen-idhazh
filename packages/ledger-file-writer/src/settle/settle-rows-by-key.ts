/** Which row of each business key survives, the first one filed or the one a preference chooses? */
import type { StoredLedgerRow } from "../ledger-types";
import { listDroppedCells } from "./list-dropped-cells";
import type { DroppedCellNotice, Preference, SettledRows, UnreadablePreferenceNotice } from "./settled-rows";
import { spellKeyCells } from "./spell-key-cells";

function settleByKey<Row extends object>(
  rows: readonly StoredLedgerRow<Row>[], key: readonly string[], prefer: Preference<Row> | undefined,
): SettledRows<Row> {
  // A record keeps the slot of the first row that held it, whichever row wins, so the order is the order of first sight.
  const kept = new Map<string, StoredLedgerRow<Row>>();
  const droppedCells: DroppedCellNotice[] = [];
  const unreadablePreferences: UnreadablePreferenceNotice[] = [];
  for (const held of rows) {
    const record = spellKeyCells(held.identity.ledger, held.row, key);
    const slot = JSON.stringify(record);
    const incumbent = kept.get(slot);
    if (incumbent === undefined) {
      kept.set(slot, held);
      continue;
    }
    const verdict = prefer?.(held.row, incumbent.row) ?? { winner: "kept" };
    if ("unreadable" in verdict) unreadablePreferences.push({ key: record, reason: verdict.unreadable });
    const [winner, loser] = verdict.winner === "later" ? [held, incumbent] : [incumbent, held];
    kept.set(slot, winner);
    for (const cell of listDroppedCells(winner.row, loser.row)) droppedCells.push({ key: record, cell });
  }
  return { rows: [...kept.values()], droppedCells, unreadablePreferences };
}

/** A repeat is the same attempt written twice, and the two rows agree, so the first row filed wins. */
export function firstWinsByKey<Row extends object>(
  rows: readonly StoredLedgerRow<Row>[], key: readonly string[],
): SettledRows<Row> {
  return settleByKey(rows, key, undefined);
}

/** A key whose repeats can disagree names a preference, which says when the later row replaces the kept one. */
export function preferByKey<Row extends object>(
  rows: readonly StoredLedgerRow<Row>[], key: readonly string[], prefer: Preference<Row>,
): SettledRows<Row> {
  return settleByKey(rows, key, prefer);
}
