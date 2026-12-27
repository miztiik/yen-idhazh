/** How does the topic job read, write and checkpoint the tree through store-graph? */
import type { TreeChange } from "@idhazh/common-contracts";
import {
  CheckpointGraphStoreResultSchema, OpenGraphStoreResultSchema, ReadGraphNodesResultSchema,
  RecordGraphChangesResultSchema, ResolveGraphIdsResultSchema, UpsertGraphRecordsResultSchema,
  WriteGraphAliasesResultSchema,
  type EdgeKind, type GraphAlias, type GraphEdge, type GraphEdgeInput, type GraphNode, type NodeKind,
  type RefusedRecord,
} from "@idhazh/store-graph/contracts";
import {
  CHECKPOINT_GRAPH_STORE_PATH, OPEN_GRAPH_STORE_PATH, READ_GRAPH_NODES_PATH, RECORD_GRAPH_CHANGES_PATH,
  RESOLVE_GRAPH_IDS_PATH, UPSERT_GRAPH_EDGES_PATH, UPSERT_GRAPH_NODES_PATH, WRITE_GRAPH_ALIASES_PATH,
} from "@idhazh/store-graph/paths";
import type { z } from "zod";
import { inBatches, type StoreCall } from "./post-store-operation";

/** A refused record would leave a broken or partial tree, so the run stops and publishes nothing. */
export class TreeWriteRefused extends Error {
  constructor(readonly operation: string, readonly refused: readonly RefusedRecord[]) {
    super(`store-graph refused ${refused.length} ${operation} records: ${[...new Set(refused.map(row => row.code))].join(", ")}`);
    this.name = "TreeWriteRefused";
  }
}

export type GraphClient = {
  open: (directory: string) => Promise<void>;
  /** Every node of one kind, stubs left out, with the active edges that start at them. */
  readKind: (kind: NodeKind) => Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }>;
  /** Every active follows and related edge, those of stubs included. */
  readRelations: () => Promise<GraphEdge[]>;
  /** Where each ID lives now: itself, its heir after a merge, or null when the store knows neither. */
  resolveIds: (ids: readonly string[]) => Promise<Map<string, string | null>>;
  upsertNodes: (nodes: readonly GraphNode[]) => Promise<void>;
  upsertEdges: (edges: readonly GraphEdgeInput[]) => Promise<void>;
  writeAliases: (aliases: readonly GraphAlias[]) => Promise<void>;
  recordChanges: (changes: readonly TreeChange[]) => Promise<void>;
  checkpoint: (changeRetentionDays: number, changeMonths: number) =>
    Promise<z.infer<typeof CheckpointGraphStoreResultSchema>>;
};

function refuseAny(operation: string, refused: readonly RefusedRecord[]) {
  if (refused.length > 0) throw new TreeWriteRefused(operation, refused);
}

export function createGraphClient(call: StoreCall, limits: { batchRecords: number; readRecords: number }): GraphClient {
  async function readPages(kind: NodeKind, edgeKinds: readonly EdgeKind[], includeRetired: boolean) {
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    let after: string | null = null;
    do {
      const page: z.infer<typeof ReadGraphNodesResultSchema> = await call(READ_GRAPH_NODES_PATH,
        { kind, limit: limits.readRecords, after, include_retired: includeRetired, edge_kinds: edgeKinds },
        ReadGraphNodesResultSchema);
      nodes.push(...page.nodes);
      edges.push(...page.edges);
      after = page.next;
    } while (after !== null);
    return { nodes, edges };
  }
  return {
    async open(directory) {
      await call(OPEN_GRAPH_STORE_PATH, { directory }, OpenGraphStoreResultSchema);
    },
    readKind: kind => readPages(kind, ["member_of"], false),
    readRelations: async () => (await readPages("story_cluster", ["follows", "related"], true)).edges,
    async resolveIds(ids) {
      const resolved = new Map<string, string | null>();
      for (const batch of inBatches(ids, limits.readRecords)) {
        const reply = await call(RESOLVE_GRAPH_IDS_PATH, { ids: batch }, ResolveGraphIdsResultSchema);
        for (const row of reply.ids) resolved.set(row.id, row.current_id);
      }
      return resolved;
    },
    async upsertNodes(nodes) {
      for (const batch of inBatches(nodes, limits.batchRecords)) {
        refuseAny("node", (await call(UPSERT_GRAPH_NODES_PATH, { nodes: batch }, UpsertGraphRecordsResultSchema)).refused);
      }
    },
    async upsertEdges(edges) {
      // Retirements go first across batches, so a member leaves one parent before it gains another.
      const ordered = [...edges].sort((a, b) => Number(a.retired_at === null) - Number(b.retired_at === null));
      for (const batch of inBatches(ordered, limits.batchRecords)) {
        refuseAny("edge", (await call(UPSERT_GRAPH_EDGES_PATH, { edges: batch }, UpsertGraphRecordsResultSchema)).refused);
      }
    },
    async writeAliases(aliases) {
      for (const batch of inBatches(aliases, limits.batchRecords)) {
        refuseAny("alias", (await call(WRITE_GRAPH_ALIASES_PATH, { aliases: batch }, WriteGraphAliasesResultSchema)).refused);
      }
    },
    async recordChanges(changes) {
      for (const batch of inBatches(changes, limits.batchRecords)) {
        refuseAny("change",
          (await call(RECORD_GRAPH_CHANGES_PATH, { changes: batch }, RecordGraphChangesResultSchema)).refused);
      }
    },
    async checkpoint(changeRetentionDays, changeMonths) {
      return call(CHECKPOINT_GRAPH_STORE_PATH,
        { change_retention_days: changeRetentionDays, change_months: changeMonths }, CheckpointGraphStoreResultSchema);
    },
  };
}
