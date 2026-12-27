/** How does a dormant event leave the hot store as a stub, and when does the stub go? */
import type { Database } from "bun:sqlite";
import type { NodeKind, RefusedRecord, RetireCounts, RetireGraphRecordsRequest } from "./declare-graph-contracts";
import { removeGraphNodes } from "./remove-graph-nodes";
import { numberRecords, RecordRefusal, writeEachRecord } from "./write-each-record";
import { dropProposalsNaming } from "./write-graph-proposals";

type Retired = Pick<RetireCounts, "retired" | "removed_nodes" | "removed_edges" | "removed_aliases">;
const NOTHING: Retired = { retired: 0, removed_nodes: 0, removed_edges: 0, removed_aliases: 0 };

/**
 * Retires a node and what sits under it through member_of edges. The members leave, except story clusters another
 * one still links to, which stay as stubs so the link keeps both ends. With `keepNode` the node stays as a stub too,
 * with its name, last report, cold month and parent.
 */
function retireNode(db: Database, id: string, month: string, retiredAt: string, keepNode: boolean): Retired {
  const node = db.query<{ retired_at: string | null }, [string]>("SELECT retired_at FROM node WHERE id = ?").get(id);
  if (node === null) throw new RecordRefusal("UNKNOWN_ID");
  if (node.retired_at !== null) return NOTHING;
  const members = db.query<{ id: string; kind: NodeKind; retired_at: string | null }, [string]>(`
    WITH RECURSIVE under (id) AS (
      SELECT source_id FROM edge WHERE target_id = ?1 AND kind = 'member_of' AND retired_at IS NULL
      UNION
      SELECT edge.source_id FROM under
        JOIN edge ON edge.target_id = under.id AND edge.kind = 'member_of' AND edge.retired_at IS NULL
    )
    SELECT node.id, node.kind, node.retired_at FROM under JOIN node ON node.id = under.id`).all(id);
  const live = members.filter(member => member.retired_at === null);
  if (live.some(member => member.kind === "event" || member.kind === "topic")) {
    throw new RecordRefusal("HAS_LIVE_MEMBERS");
  }
  const leaving = JSON.stringify([id, ...members.map(member => member.id)]);
  const linked = new Set(db.query<{ id: string }, [string]>(`
    SELECT source_id AS id FROM edge WHERE source_id IN (SELECT value FROM json_each(?1))
      AND target_id NOT IN (SELECT value FROM json_each(?1)) AND kind <> 'member_of' AND retired_at IS NULL
    UNION
    SELECT target_id FROM edge WHERE target_id IN (SELECT value FROM json_each(?1))
      AND source_id NOT IN (SELECT value FROM json_each(?1)) AND kind <> 'member_of' AND retired_at IS NULL`)
    .all(leaving).map(row => row.id));
  const candidates = [id, ...live.map(member => member.id)];
  const stubs = candidates.filter(each => (keepNode && each === id) || linked.has(each));
  const staying = new Set(stubs);
  const removed = candidates.filter(each => !staying.has(each));
  const gone = removeGraphNodes(db, removed);
  const kept = JSON.stringify(stubs);
  // History lives in the change records, so the stubs shed their retired edges.
  const shed = db.query(`DELETE FROM edge WHERE retired_at IS NOT NULL
    AND (source_id IN (SELECT value FROM json_each(?1)) OR target_id IN (SELECT value FROM json_each(?1)))`).run(kept).changes;
  db.query(`UPDATE node SET retired_at = ?, cold_month = ?, state = 'dormant'
    WHERE id IN (SELECT value FROM json_each(?))`).run(retiredAt, month, kept);
  dropProposalsNaming(db, [...stubs, ...removed]);
  return {
    retired: stubs.length, removed_nodes: gone.nodes, removed_edges: gone.edges + shed, removed_aliases: gone.aliases,
  };
}

export function retireGraphRecords(
  db: Database, request: RetireGraphRecordsRequest, retiredAt: string,
): { counts: RetireCounts; refused: RefusedRecord[] } {
  // A refusal's index counts through ids, then history_only_ids.
  const retirements = [
    ...request.ids.map(id => ({ id, keepNode: true })),
    ...request.history_only_ids.map(id => ({ id, keepNode: false })),
  ];
  return db.transaction(() => {
    const counts: RetireCounts = { ...NOTHING, expired_stubs: 0 };
    const { refused } = writeEachRecord(db, numberRecords(retirements), each => each.id, ({ id, keepNode }) => {
      const retired = retireNode(db, id, request.month, retiredAt, keepNode);
      for (const key of Object.keys(retired) as (keyof Retired)[]) counts[key] += retired[key];
    });
    if (request.expire_cold_months_before !== null) {
      const expired = db.query<{ id: string }, [string]>("SELECT id FROM node WHERE cold_month < ?")
        .all(request.expire_cold_months_before).map(row => row.id);
      const gone = removeGraphNodes(db, expired);
      dropProposalsNaming(db, expired);
      counts.expired_stubs = gone.nodes;
      counts.removed_edges += gone.edges;
      counts.removed_aliases += gone.aliases;
    }
    return { counts, refused };
  })();
}
