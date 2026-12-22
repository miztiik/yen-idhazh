/** How many cells and milliseconds does packing the entries of a period cost, from their rows and the ledger's declared columns? */
import { TaskInputError } from "./declare-task-errors";

// ESTIMATES, not measurements of the runner (CLAUDE.md Guardrail 10). The first Linux measurement of the packing, which
// the wide-ledger enabling row takes, replaces both numbers; until then they err on the slow side, because a wake that
// stops early at a period costs a later wake, and a job killed at its timeout loses the shard's whole work.
//
// Microseconds a cell costs to read, settle, write and verify. The slowest measured packing of real data was 66.6
// microseconds a cell (one 14,990-row, 151-column month as a one-file year, 151 s, on a loaded Windows machine); the
// writer alone measured 16 to 21. Rounded up to 70.
export const ESTIMATED_MICROSECONDS_PER_CELL = 70;
// Milliseconds one pack costs whatever it holds: starting the engine, listing, reading the footers and renaming. "A day
// pack is seconds" was the measured order of magnitude; two seconds is that, taken at its top.
export const ESTIMATED_MILLISECONDS_PER_PACK = 2000;

export type PackCost = Readonly<{
  // Cells the pack writes: its rows times the columns the ledger declares.
  cells: number;
  // How long the pack is estimated to take.
  milliseconds: number;
}>;

/**
 * The cost of packing the entries of one period into its file: the days of a month, the months of a year or the month
 * and the late days of a re-opened month. A day packed from raw files has no entry whose rows the index can say, so a
 * day is the cost of a pack and no more. Read from the entries' `rows` alone: nothing is opened.
 */
export function estimatePackCost(entries: Iterable<Readonly<{ rows: number }>>, columns: number): PackCost {
  if (!Number.isInteger(columns) || columns < 1) throw new TaskInputError(`a ledger declares at least one column, not ${columns}`);
  let rows = 0;
  for (const entry of entries) {
    if (!Number.isInteger(entry.rows) || entry.rows < 0) throw new TaskInputError(`an entry holds a whole number of rows, not ${entry.rows}`);
    rows += entry.rows;
  }
  const cells = rows * columns;
  return { cells, milliseconds: ESTIMATED_MILLISECONDS_PER_PACK + Math.ceil((cells * ESTIMATED_MICROSECONDS_PER_CELL) / 1000) };
}
