/** How does a caller read nodes by id or kind, and the neighbourhood around one node? */
import type { Database } from "bun:sqlite";
import type {
  EdgeKind, GraphEdge, GraphNode, ReadGraphNeighbourhoodRequest, ReadGraphNodesRequest,
} from "./declare-graph-contracts";
import { readEdgeRow, readNodeRow, type EdgeRow, type NodeRow } from "./map-graph-rows";
import { GraphRefusal } from "./refuse-graph-request";

function readOutgoingEdges(db: Database, ids: readonly string[], kinds: readonly EdgeKind[]): GraphEdge[] {
  return db.query<EdgeRow, [string, string]>(`
    SELECT * FROM edge WHERE source_id IN (SELECT value FROM json_each(?1))
      AND kind IN (SELECT value FROM json_each(?2)) AND retired_at IS NULL
    ORDER BY source_id, kind, target_id`).all(JSON.stringify(ids), JSON.stringify(kinds)).map(readEdgeRow);
}

export function readGraphNodes(
  db: Database, request: ReadGraphNodesRequest,
): { nodes: GraphNode[]; edges: GraphEdge[]; missing: string[]; next: string | null } {
  let rows: NodeRow[];
  let missing: string[] = [];
  let next: string | null = null;
  if ("ids" in request) {
    const ids = [...new Set(request.ids)];
    rows = db.query<NodeRow, [string]>("SELECT * FROM node WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id")
      .all(JSON.stringify(ids));
    const found = new Set(rows.map(row => row.id));
    missing = ids.filter(id => !found.has(id));
  } else {
    const live = request.include_retired ? "" : "AND retired_at IS NULL";
    rows = db.query<NodeRow, [string, string, number]>(
      `SELECT * FROM node WHERE kind = ? AND id > ? ${live} ORDER BY id LIMIT ?`)
      .all(request.kind, request.after ?? "", request.limit + 1);
    if (rows.length > request.limit) {
      rows = rows.slice(0, request.limit);
      next = rows.at(-1)!.id;
    }
  }
  const edges = request.edge_kinds.length === 0 ? [] : readOutgoingEdges(db, rows.map(row => row.id), request.edge_kinds);
  return { nodes: rows.map(readNodeRow), edges, missing, next };
}

const STEPS = {
  out: "SELECT edge.target_id, walk.depth + 1 FROM walk JOIN edge ON edge.source_id = walk.id",
  in: "SELECT edge.source_id, walk.depth + 1 FROM walk JOIN edge ON edge.target_id = walk.id",
} as const;

/** Nodes within `depth` steps over active edges, nearest first, and the edges among them. */
export function readGraphNeighbourhood(
  db: Database, request: ReadGraphNeighbourhoodRequest,
): { nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean } {
  const { id, depth, limit } = request;
  if (db.query("SELECT 1 FROM node WHERE id = ?").get(id) === null) {
    throw new GraphRefusal("GRAPH_UNKNOWN_ID", "no node has this id");
  }
  const kinds = JSON.stringify(request.edge_kinds);
  const steps = (request.direction === "both" ? [STEPS.out, STEPS.in] : [STEPS[request.direction]]).map(step =>
    `${step} WHERE walk.depth < ?2 AND edge.retired_at IS NULL AND edge.kind IN (SELECT value FROM json_each(?3))`);
  // Ordered by depth, so the walk is breadth first. A node appears at most once per depth, so this many rows
  // hold limit + 1 nodes whenever there are that many.
  const found = db.query<{ id: string }, [string, number, string, number, number]>(`
    WITH RECURSIVE walk (id, depth) AS (
      VALUES (?1, 0)
      UNION ${steps.join(" UNION ")}
      ORDER BY 2 LIMIT ?4
    )
    SELECT id FROM walk GROUP BY id ORDER BY min(depth), id LIMIT ?5`)
    .all(id, depth, kinds, (limit + 1) * (depth + 1), limit + 1);
  const ids = JSON.stringify(found.slice(0, limit).map(row => row.id));
  const nodes = db.query<NodeRow, [string]>(
    "SELECT node.* FROM json_each(?) AS wanted JOIN node ON node.id = wanted.value ORDER BY wanted.key").all(ids);
  const edges = db.query<EdgeRow, [string, string]>(`
    SELECT * FROM edge WHERE source_id IN (SELECT value FROM json_each(?1))
      AND target_id IN (SELECT value FROM json_each(?1))
      AND kind IN (SELECT value FROM json_each(?2)) AND retired_at IS NULL
    ORDER BY source_id, kind, target_id`).all(ids, kinds);
  return { nodes: nodes.map(readNodeRow), edges: edges.map(readEdgeRow), truncated: found.length > limit };
}
