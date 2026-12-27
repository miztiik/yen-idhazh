/** How do nodes leave the store together with every edge that names them? Aliases stay: a merged id is never free. */
import type { Database } from "bun:sqlite";

export function removeGraphNodes(db: Database, ids: readonly string[]): { nodes: number; edges: number } {
  const list = JSON.stringify(ids);
  const edges = db.query(`DELETE FROM edge WHERE source_id IN (SELECT value FROM json_each(?1))
    OR target_id IN (SELECT value FROM json_each(?1))`).run(list).changes;
  const nodes = db.query("DELETE FROM node WHERE id IN (SELECT value FROM json_each(?))").run(list).changes;
  return { nodes, edges };
}
