/** How are changes recorded, and read back across the hot table and the month files? */
import type { Database } from "bun:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { GraphChange, ReadGraphChangesRequest, RefusedRecord } from "./declare-graph-contracts";
import { compareChanges, listFiledMonths, readChangeMonth, type ChangeCursor } from "./keep-change-months";
import { readChangeRow, type ChangeRow } from "./map-graph-rows";
import { numberRecords, RecordRefusal, writeEachRecord } from "./write-each-record";

export function recordGraphChanges(
  db: Database, changes: readonly GraphChange[],
): { recorded: string[]; refused: RefusedRecord[] } {
  const insert = db.query(`
    INSERT INTO change (change_id, op, level, subject_id, from_ids, to_ids, weight, evidence, reason, rule_version, decided_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const held = db.query<ChangeRow, [string]>("SELECT * FROM change WHERE change_id = ?");
  const result = writeEachRecord(db, numberRecords(changes), change => change.change_id, change => {
    const row = held.get(change.change_id);
    if (row !== null) {
      // A retry records the same change again; another change under a taken id is refused.
      if (!isDeepStrictEqual(readChangeRow(row), change)) throw new RecordRefusal("CHANGE_ID_TAKEN");
      return;
    }
    insert.run(change.change_id, change.op, change.level, change.subject_id, JSON.stringify(change.from_ids),
      JSON.stringify(change.to_ids), change.weight, JSON.stringify(change.evidence), change.reason,
      change.rule_version, change.decided_at);
  });
  return { recorded: result.written.map(record => record.item.change_id), refused: result.refused };
}

/** Changes decided from `since` up to `until`, oldest first. Only month files inside the window are read. */
export async function readGraphChanges(
  db: Database, directory: string, request: ReadGraphChangesRequest,
): Promise<{ changes: GraphChange[]; next: ChangeCursor | null }> {
  const { since, until, after, limit } = request;
  const start = after !== null && after.decided_at > since ? after.decided_at : since;
  const hot = db.query<ChangeRow, [string, string | null, string, string, number]>(`
    SELECT * FROM change WHERE decided_at >= ?1 AND (?2 IS NULL OR decided_at < ?2)
      AND (decided_at, change_id) > (?3, ?4)
    ORDER BY decided_at, change_id LIMIT ?5`)
    .all(start, until, after?.decided_at ?? "", after?.change_id ?? "", limit + 1).map(readChangeRow);
  const filed: GraphChange[] = [];
  const months = listFiledMonths(db)
    .filter(month => month >= start.slice(0, 7) && (until === null || month <= until.slice(0, 7)));
  for (const month of months) {
    filed.push(...(await readChangeMonth(directory, month)).filter(change => change.decided_at >= since
      && (until === null || change.decided_at < until) && (after === null || compareChanges(change, after) > 0)));
    // Later months hold only later changes.
    if (filed.length > limit) break;
  }
  const merged = [...new Map([...filed, ...hot].map(change => [change.change_id, change])).values()].sort(compareChanges);
  const changes = merged.slice(0, limit);
  const last = changes.at(-1);
  return {
    changes,
    next: merged.length > limit && last ? { decided_at: last.decided_at, change_id: last.change_id } : null,
  };
}
