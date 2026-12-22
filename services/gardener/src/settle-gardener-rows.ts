/** Which rows of one UTC day's files are current: one answer for each work unit, and one row for each record key? */
import type { CollectionPruneRow } from "@idhazh/common-contracts";
import type { StoredLedgerRow } from "@idhazh/ledger-file-writer";

// One task, one wake, one row: in one run a task runs in exactly one job and one shard, so neither cell is in
// the key - with them, a shard split that ran one task twice would keep both rows.
const recordKeyOf = (row: CollectionPruneRow): string => JSON.stringify([row.date, row.run_id, row.task]);

/**
 * The current rows of a union of files, in the order given. `files` holds each file's rows, oldest file first, and
 * a compact file comes before the raw files of its day: its rows were written before any raw file that arrived
 * after it. For each work unit the rows of one file are kept - the last file holding that unit's highest attempt -
 * and every other row of the unit goes, so a re-run replaces its first try rather than adding to it, even when it
 * filed fewer rows. Of the rows left, one whole row of each key is kept, and the first one filed wins: this key
 * declares no preference of its own.
 */
export function settleGardenerRows(files: readonly (readonly StoredLedgerRow<CollectionPruneRow>[])[]): CollectionPruneRow[] {
  const current = new Map<string, readonly [attempt: number, position: number]>();
  files.forEach((rows, position) => {
    for (const { identity } of rows) {
      const best = current.get(identity.unit_id);
      if (best === undefined || identity.attempt > best[0] || (identity.attempt === best[0] && position > best[1])) {
        current.set(identity.unit_id, [identity.attempt, position]);
      }
    }
  });
  const kept = new Map<string, CollectionPruneRow>();
  files.forEach((rows, position) => {
    for (const { identity, row } of rows) {
      const best = current.get(identity.unit_id);
      if (best?.[0] !== identity.attempt || best[1] !== position) continue;
      const record = recordKeyOf(row);
      if (!kept.has(record)) kept.set(record, row);
    }
  });
  return [...kept.values()];
}
