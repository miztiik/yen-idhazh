/** Which merge and split proposals does the store hold, and in how many runs was each seen? */
import type { Database } from "bun:sqlite";
import { createUuidV5 } from "../../../packages/ledger-file-writer/src/uuid/name-id";
import type { GraphProposal, RefusedRecord, WriteGraphProposalsRequest } from "./declare-graph-contracts";
import { readProposalRow, type ProposalRow } from "./map-graph-rows";
import { numberRecords, RecordRefusal, writeEachRecord } from "./write-each-record";

// The namespace proposal ids are derived in, so the same kind and nodes are the same proposal in every run.
export const GRAPH_PROPOSAL_NAMESPACE = "b7a1c9e4-3f2d-4e6b-8a75-d1c0e9f4a268";

/** Removes held proposals naming any of these nodes: the nodes are gone or cold. */
export function dropProposalsNaming(db: Database, ids: readonly string[]): void {
  db.query(`DELETE FROM proposal WHERE EXISTS (
    SELECT 1 FROM json_each(proposal.node_ids) AS named WHERE named.value IN (SELECT value FROM json_each(?)))`)
    .run(JSON.stringify(ids));
}

/** Removes the proposals a run checked and never sent; called once the run's writes are done. */
export function dropUnseenProposals(db: Database): void {
  db.run("DELETE FROM proposal WHERE unseen = 1");
}

export function writeGraphProposals(
  db: Database, request: WriteGraphProposalsRequest, seenAt: string,
): { proposals: GraphProposal[]; unseen: string[]; refused: RefusedRecord[] } {
  const sent = numberRecords(request.proposals.map(proposal => {
    const node_ids = [...new Set(proposal.node_ids)].sort();
    return { kind: proposal.kind, node_ids, id: createUuidV5(GRAPH_PROPOSAL_NAMESPACE, JSON.stringify([proposal.kind, ...node_ids])) };
  }));
  // A proposal sent twice in one call is answered once.
  const unique = [...new Map(sent.map(record => [record.item.id, record])).values()];
  // Each run that sends it counts once, however many calls or attempts it takes.
  const insert = db.query(`
    INSERT INTO proposal (id, kind, node_ids, first_seen_at, agreeing_runs, last_run_id) VALUES (?, ?, ?, ?, 1, ?)
    ON CONFLICT (id) DO UPDATE SET
      agreeing_runs = agreeing_runs + (last_run_id <> excluded.last_run_id), last_run_id = excluded.last_run_id, unseen = 0`);
  const known = db.query<{ count: number }, [string]>("SELECT count(*) AS count FROM node WHERE id IN (SELECT value FROM json_each(?))");
  return db.transaction(() => {
    const result = writeEachRecord(db, unique, proposal => proposal.id, proposal => {
      const list = JSON.stringify(proposal.node_ids);
      if (known.get(list)!.count !== proposal.node_ids.length) throw new RecordRefusal("UNKNOWN_ID");
      insert.run(proposal.id, proposal.kind, list, seenAt, request.run_id);
    });
    // Marked, not removed: a later call of this run may still send one.
    const unseen = db.query<{ id: string }, [string, string]>(`
      UPDATE proposal SET unseen = 1 WHERE last_run_id <> ?2
        AND EXISTS (SELECT 1 FROM json_each(proposal.node_ids) AS named WHERE named.value IN (SELECT value FROM json_each(?1)))
      RETURNING id`).all(JSON.stringify(request.checked_ids), request.run_id).map(row => row.id);
    const held = db.query<ProposalRow, [string]>(
      "SELECT id, kind, node_ids, first_seen_at, agreeing_runs FROM proposal WHERE id = ?");
    return {
      proposals: result.written.map(record => readProposalRow(held.get(record.item.id)!)), unseen, refused: result.refused,
    };
  })();
}
