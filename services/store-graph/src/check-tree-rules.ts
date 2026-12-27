/** Which tree rules does the stored graph break? */
import type { Database } from "bun:sqlite";
import type { GraphViolation } from "./declare-graph-contracts";
import type { GraphConfig } from "./load-graph-config";

/** Nodes left after trimming every node with no way in or no way out: those on a cycle or between cycles. */
function findCycleNodes(edges: readonly { source_id: string; target_id: string }[]): string[] {
  const next = new Map<string, Set<string>>();
  const previous = new Map<string, Set<string>>();
  for (const { source_id, target_id } of edges) {
    for (const id of [source_id, target_id]) {
      if (!next.has(id)) next.set(id, new Set());
      if (!previous.has(id)) previous.set(id, new Set());
    }
    next.get(source_id)!.add(target_id);
    previous.get(target_id)!.add(source_id);
  }
  const ends = [...next.keys()].filter(id => next.get(id)!.size === 0 || previous.get(id)!.size === 0);
  while (ends.length > 0) {
    const id = ends.pop()!;
    if (!next.has(id)) continue;
    for (const after of next.get(id)!) {
      previous.get(after)!.delete(id);
      if (previous.get(after)!.size === 0) ends.push(after);
    }
    for (const before of previous.get(id)!) {
      next.get(before)!.delete(id);
      if (next.get(before)!.size === 0) ends.push(before);
    }
    next.delete(id);
    previous.delete(id);
  }
  return [...next.keys()].sort();
}

export function checkTreeRules(db: Database, config: GraphConfig): GraphViolation[] {
  const violations: GraphViolation[] = [];
  const dangling = db.query<{ rowid: number }, []>("PRAGMA foreign_key_check(edge)").all();
  for (const { rowid } of dangling) {
    const row = db.query<{ id: string }, [number]>("SELECT id FROM edge WHERE rowid = ?").get(rowid);
    violations.push({ rule: "DANGLING_EDGE", id: row?.id ?? null });
  }
  const orphans = db.query<{ id: string }, [string]>(`
    SELECT id FROM node WHERE retired_at IS NULL AND kind IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM edge WHERE source_id = node.id AND kind = 'member_of' AND retired_at IS NULL)
    ORDER BY id`).all(JSON.stringify(config.parent_required_kinds));
  violations.push(...orphans.map(row => ({ rule: "MISSING_PARENT" as const, id: row.id })));
  // The trigger checks new edges; settings may have turned a parent rule off since an older one was written.
  const misplaced = db.query<{ id: string }, []>(`
    SELECT edge.id FROM edge
      JOIN node AS child ON child.id = edge.source_id JOIN node AS parent ON parent.id = edge.target_id
    WHERE edge.kind = 'member_of' AND edge.retired_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM parent_rule WHERE child_kind = child.kind AND parent_kind = parent.kind)
    ORDER BY edge.id`).all();
  violations.push(...misplaced.map(row => ({ rule: "PARENT_KIND" as const, id: row.id })));
  const stubbed = db.query<{ id: string }, []>(`
    SELECT edge.source_id AS id FROM edge
      JOIN node AS child ON child.id = edge.source_id JOIN node AS parent ON parent.id = edge.target_id
    WHERE edge.kind = 'member_of' AND edge.retired_at IS NULL AND child.retired_at IS NULL AND parent.retired_at IS NOT NULL
    ORDER BY edge.source_id`).all();
  violations.push(...stubbed.map(row => ({ rule: "RETIRED_PARENT" as const, id: row.id })));
  const active = db.query<{ source_id: string; target_id: string }, [string]>(
    "SELECT source_id, target_id FROM edge WHERE kind = ? AND retired_at IS NULL");
  for (const kind of config.acyclic_kinds) {
    violations.push(...findCycleNodes(active.all(kind)).map(id => ({ rule: "CYCLE" as const, id })));
  }
  return violations;
}
