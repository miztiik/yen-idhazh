/** Which run-shards row stands for a run: the last numeric count, by the order its file was first filed in? */
import type { StoredLedgerRow } from "../ledger-types";
import { refuseForeignLedgerRows } from "./refuse-foreign-ledger-rows";
import type { DeclaredKey, SettleStrategy } from "./settled-rows";
import { spellKeyCells } from "./spell-key-cells";

type Needed = Readonly<{ shards: number | null; written_at_ms: number; file_id: string }>;

/** A numeric count beats an unknown one, then the later filing instant, then the larger file id. A tie keeps the row on record. */
const outranks = (row: Needed, other: Needed): boolean =>
  (row.shards !== null) !== (other.shards !== null) ? row.shards !== null
    : row.written_at_ms !== other.written_at_ms ? row.written_at_ms > other.written_at_ms
      : row.file_id > other.file_id;

/**
 * Each row carries the `written_at_ms` and `file_id` of the file it was first filed in, and settlement reads those instead
 * of the order the files arrive in, so a packing schedule cannot choose a different correction and a compact file's own
 * clock cannot promote a row. A later unknown never erases a measurement, and no work-unit ranking applies.
 */
export function runShards<Row extends Needed>({ ledger, key }: DeclaredKey): SettleStrategy<Row> {
  return files => {
    refuseForeignLedgerRows(ledger, files);
    const kept = new Map<string, StoredLedgerRow<Row>>();
    for (const rows of files) {
      for (const held of rows) {
        const slot = JSON.stringify(spellKeyCells(ledger, held.row, key));
        const incumbent = kept.get(slot);
        if (incumbent === undefined || outranks(held.row, incumbent.row)) kept.set(slot, held);
      }
    }
    return { rows: [...kept.values()], droppedCells: [], unreadablePreferences: [] };
  };
}
