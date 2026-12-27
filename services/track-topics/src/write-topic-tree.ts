/** Which graph writes turn the loaded tree into the run's tree? */
import type { TreeChange } from "@idhazh/common-contracts";
import type { GraphAlias, GraphEdgeInput } from "@idhazh/store-graph/contracts";
import type { GraphClient } from "./call-graph-api";
import type { TopicTree } from "./declare-topic-tree";
import { encodeTreeMemberships, encodeTreeNodes, type Membership } from "./map-tree-records";

export type StoredTree = { nodes: ReadonlyMap<string, string>; memberships: ReadonlyMap<string, Membership> };

/** Taken right after loading, before the run changes anything. */
export const captureStoredTree = (tree: TopicTree): StoredTree => ({
  nodes: new Map([...encodeTreeNodes(tree)].map(([id, node]) => [id, JSON.stringify(node)])),
  memberships: encodeTreeMemberships(tree),
});

const memberEdge = (source_id: string, membership: Membership, at: string, retired: boolean): GraphEdgeInput => ({
  kind: "member_of", source_id, target_id: membership.target_id,
  weight: membership.weight?.value ?? null,
  weight_kind: membership.weight === null ? null : membership.weight.kind ?? "cosine",
  weight_version: membership.weight?.version ?? null, evidence: {}, created_at: at, retired_at: retired ? at : null,
});

export async function writeTopicTree(input: {
  graph: GraphClient;
  stored: StoredTree;
  tree: TopicTree;
  aliases: readonly GraphAlias[];
  /** Follows and related edges to write or retire. */
  relations?: readonly GraphEdgeInput[];
  changes: readonly TreeChange[];
  now: string;
}): Promise<void> {
  const { graph, stored, now } = input;
  const nodes = encodeTreeNodes(input.tree);
  const memberships = encodeTreeMemberships(input.tree);
  // A story cluster kept as a stub for its thread may come back, so it leaves the stub's event before it wakes.
  const added = [...nodes.values()].filter(node => node.kind === "story_cluster" && !stored.nodes.has(node.id));
  const { edges: held } = await graph.readNodes(added.map(node => node.id));
  await graph.upsertEdges(held.map(({ id: _old, ...edge }) => ({ ...edge, retired_at: now })));
  await graph.upsertNodes([...nodes].filter(([id, node]) => stored.nodes.get(id) !== JSON.stringify(node))
    .map(([, node]) => node));
  const edges: GraphEdgeInput[] = [];
  for (const [id, before] of stored.memberships) {
    // A merged node takes its own edge with it, so only a member that stays leaves its old parent.
    if (nodes.has(id) && memberships.get(id)?.target_id !== before.target_id) edges.push(memberEdge(id, before, now, true));
  }
  for (const [id, after] of memberships) {
    const before = stored.memberships.get(id);
    if (before?.target_id === after.target_id && before.weight?.value === after.weight?.value
      && before.weight?.version === after.weight?.version) continue;
    edges.push(memberEdge(id, after, now, false));
  }
  await graph.upsertEdges(edges);
  await graph.writeAliases(input.aliases);
  // After the merges, which take the merged clusters' links with them.
  await graph.upsertEdges(input.relations ?? []);
  await graph.recordChanges(input.changes);
}
