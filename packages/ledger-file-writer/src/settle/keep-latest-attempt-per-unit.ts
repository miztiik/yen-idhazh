/** Which rows of each work unit are its latest attempt? */
import type { StoredLedgerRow } from "../ledger-types";
import type { StoredFiles } from "./settled-rows";

type Rank = readonly [attempt: number, position: number];

const outranks = (rank: Rank, other: Rank) => rank[0] > other[0] || (rank[0] === other[0] && rank[1] > other[1]);

/**
 * Per `unit_id` the rows of one file survive: the last file holding the unit's highest attempt. A re-run replaces its
 * first try even when it filed fewer rows, and one attempt that wrote a unit twice is its later write. Rows keep the
 * order they came in.
 */
export function keepLatestAttemptPerUnit<Row extends object>(files: StoredFiles<Row>): StoredLedgerRow<Row>[] {
  const current = new Map<string, Rank>();
  files.forEach((rows, position) => {
    for (const { identity } of rows) {
      const rank: Rank = [identity.attempt, position];
      const best = current.get(identity.unit_id);
      if (best === undefined || outranks(rank, best)) current.set(identity.unit_id, rank);
    }
  });
  const kept: StoredLedgerRow<Row>[] = [];
  files.forEach((rows, position) => {
    for (const held of rows) {
      const best = current.get(held.identity.unit_id);
      if (best !== undefined && best[0] === held.identity.attempt && best[1] === position) kept.push(held);
    }
  });
  return kept;
}
