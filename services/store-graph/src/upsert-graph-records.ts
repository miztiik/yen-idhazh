/** How are nodes and edges written into the open store? */
import type { Database } from "bun:sqlite";
import { createUuidV5 } from "../../../packages/ledger-file-writer/src/uuid/name-id";
import { NODE_KINDS, type EdgeKind, type GraphEdgeInput, type GraphNode, type RefusedRecord } from "./declare-graph-contracts";
import { numberRecords, writeEachRecord } from "./write-each-record";

// The namespace every edge id is derived in; changing it would rename every edge.
export const GRAPH_EDGE_NAMESPACE = "0f6c3a52-7d1e-4b8a-9c44-2a9e5f1d8b37";

export function nameGraphEdge(sourceId: string, targetId: string, kind: EdgeKind): string {
  return createUuidV5(GRAPH_EDGE_NAMESPACE, JSON.stringify([sourceId, targetId, kind]));
}

export type UpsertOutcome = { written: string[]; refused: RefusedRecord[] };

export function upsertGraphNodes(db: Database, nodes: readonly GraphNode[]): UpsertOutcome {
  // A node keeps the created_at it was first written with.
  const insert = db.query(`
    INSERT INTO node (id, kind, name, props, state, created_at, last_report_at, retired_at, cold_month)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, name = excluded.name, props = excluded.props,
      state = excluded.state, last_report_at = excluded.last_report_at, retired_at = excluded.retired_at,
      cold_month = excluded.cold_month`);
  // Parents come back before their members and members retire before their parents, so one batch may do either.
  const level = (node: GraphNode) => NODE_KINDS.indexOf(node.kind);
  const numbered = numberRecords(nodes);
  const ordered = [
    ...numbered.filter(record => record.item.retired_at === null).sort((a, b) => level(b.item) - level(a.item)),
    ...numbered.filter(record => record.item.retired_at !== null).sort((a, b) => level(a.item) - level(b.item)),
  ];
  const result = writeEachRecord(db, ordered, node => node.id, node => {
    insert.run(node.id, node.kind, node.name, JSON.stringify(node.props), node.state, node.created_at,
      node.last_report_at, node.retired_at, node.cold_month);
  });
  return { written: result.written.map(record => record.item.id), refused: result.refused };
}

export function upsertGraphEdges(db: Database, edges: readonly GraphEdgeInput[]): UpsertOutcome {
  const insert = db.query(`
    INSERT INTO edge (id, kind, source_id, target_id, weight, weight_kind, weight_version, evidence, created_at, retired_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET weight = excluded.weight, weight_kind = excluded.weight_kind,
      weight_version = excluded.weight_version, evidence = excluded.evidence, retired_at = excluded.retired_at`);
  const named = numberRecords(edges.map(edge => ({ ...edge, id: nameGraphEdge(edge.source_id, edge.target_id, edge.kind) })));
  // Retirements first, so one batch can move a member to another parent in either order.
  const ordered = [
    ...named.filter(record => record.item.retired_at !== null),
    ...named.filter(record => record.item.retired_at === null),
  ];
  const result = writeEachRecord(db, ordered, edge => edge.id, edge => {
    insert.run(edge.id, edge.kind, edge.source_id, edge.target_id, edge.weight, edge.weight_kind,
      edge.weight_version, JSON.stringify(edge.evidence), edge.created_at, edge.retired_at);
  });
  return { written: result.written.map(record => record.item.id), refused: result.refused };
}
