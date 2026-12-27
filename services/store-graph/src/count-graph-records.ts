/** How many records of each kind does the open store hold? */
import type { Database } from "bun:sqlite";
import { EDGE_KINDS, NODE_KINDS, type GraphCounts } from "./declare-graph-contracts";

export function countGraphRecords(db: Database): GraphCounts {
  const byKind = <Kind extends string>(table: "node" | "edge", kinds: readonly Kind[]) => {
    const counted = Object.fromEntries(kinds.map(kind => [kind, 0])) as Record<Kind, number>;
    for (const row of db.query<{ kind: Kind; count: number }, []>(
      `SELECT kind, count(*) AS count FROM ${table} WHERE retired_at IS NULL GROUP BY kind`).all()) {
      counted[row.kind] = row.count;
    }
    return counted;
  };
  const count = (from: string) => db.query<{ count: number }, []>(`SELECT count(*) AS count FROM ${from}`).get()!.count;
  return {
    nodes: byKind("node", NODE_KINDS),
    edges: byKind("edge", EDGE_KINDS),
    retired_nodes: count("node WHERE retired_at IS NOT NULL"),
    aliases: count("alias"),
    changes: count("change"),
    proposals: count("proposal"),
  };
}
