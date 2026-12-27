/** How does the topic job read, write and checkpoint the tree through store-graph? */
import type { TreeChange } from "@idhazh/common-contracts";
import {
  CheckpointGraphStoreResultSchema, OpenGraphStoreResultSchema, ReadGraphChangesResultSchema,
  ReadGraphNodesResultSchema, RecordGraphChangesResultSchema, ResolveGraphIdsResultSchema,
  RetireGraphRecordsResultSchema, UpsertGraphRecordsResultSchema, WriteGraphAliasesResultSchema,
  WriteGraphProposalsResultSchema,
  type GraphAlias, type GraphEdge, type GraphEdgeInput, type GraphNode, type GraphProposal, type NodeKind,
  type RefusedRecord,
} from "@idhazh/store-graph/contracts";
import {
  CHECKPOINT_GRAPH_STORE_PATH, OPEN_GRAPH_STORE_PATH, READ_GRAPH_CHANGES_PATH, READ_GRAPH_NODES_PATH,
  RECORD_GRAPH_CHANGES_PATH, RESOLVE_GRAPH_IDS_PATH, RETIRE_GRAPH_RECORDS_PATH, UPSERT_GRAPH_EDGES_PATH,
  UPSERT_GRAPH_NODES_PATH, WRITE_GRAPH_ALIASES_PATH, WRITE_GRAPH_PROPOSALS_PATH,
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
  /** These nodes, stubs included, with the active member edges that start at them. */
  readNodes: (ids: readonly string[]) => Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }>;
  /** Where each ID lives now: itself, its heir after a merge, or null when the store knows neither. */
  resolveIds: (ids: readonly string[]) => Promise<Map<string, string | null>>;
  upsertNodes: (nodes: readonly GraphNode[]) => Promise<void>;
  upsertEdges: (edges: readonly GraphEdgeInput[]) => Promise<void>;
  writeAliases: (aliases: readonly GraphAlias[]) => Promise<void>;
  recordChanges: (changes: readonly TreeChange[]) => Promise<void>;
  /** Changes decided at or after `since`, oldest first. */
  readChanges: (since: string) => Promise<TreeChange[]>;
  /** Every active follows and related edge, those of stubs included. */
  readRelations: () => Promise<GraphEdge[]>;
  /**
   * The proposals this run found, answered with the runs that agree on each. A held one naming a checked node that the
   * run does not send again goes at the checkpoint.
   */
  writeProposals: (
    runId: string, proposals: readonly Pick<GraphProposal, "kind" | "node_ids">[], checkedIds: readonly string[],
  ) => Promise<GraphProposal[]>;
  /** Retires nodes into a cold month; returns the stubs old enough to have expired. */
  retire: (request: {
    ids: readonly string[]; history_only_ids: readonly string[]; month: string; expire_cold_months_before: string;
  }) => Promise<string[]>;
  checkpoint: (changeRetentionDays: number, changeMonths: number) =>
    Promise<z.infer<typeof CheckpointGraphStoreResultSchema>>;
};

function refuseAny(operation: string, refused: readonly RefusedRecord[]) {
  if (refused.length > 0) throw new TreeWriteRefused(operation, refused);
}

export function createGraphClient(call: StoreCall, limits: { batchRecords: number; readRecords: number }): GraphClient {
  return {
    async open(directory) {
      await call(OPEN_GRAPH_STORE_PATH, { directory }, OpenGraphStoreResultSchema);
    },
    async readKind(kind) {
      const nodes: GraphNode[] = [];
      const edges: GraphEdge[] = [];
      let after: string | null = null;
      do {
        const page: z.infer<typeof ReadGraphNodesResultSchema> = await call(READ_GRAPH_NODES_PATH,
          { kind, limit: limits.readRecords, after, edge_kinds: ["member_of"] }, ReadGraphNodesResultSchema);
        nodes.push(...page.nodes);
        edges.push(...page.edges);
        after = page.next;
      } while (after !== null);
      return { nodes, edges };
    },
    async readNodes(ids) {
      const nodes: GraphNode[] = [];
      const edges: GraphEdge[] = [];
      for (const batch of inBatches(ids, limits.readRecords)) {
        const page = await call(READ_GRAPH_NODES_PATH, { ids: batch, edge_kinds: ["member_of"] }, ReadGraphNodesResultSchema);
        nodes.push(...page.nodes);
        edges.push(...page.edges);
      }
      return { nodes, edges };
    },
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
    async readChanges(since) {
      const changes: TreeChange[] = [];
      let after: z.infer<typeof ReadGraphChangesResultSchema>["next"] = null;
      do {
        const page: z.infer<typeof ReadGraphChangesResultSchema> = await call(READ_GRAPH_CHANGES_PATH,
          { since, after, limit: limits.readRecords }, ReadGraphChangesResultSchema);
        changes.push(...page.changes);
        after = page.next;
      } while (after !== null);
      return changes;
    },
    async readRelations() {
      const edges: GraphEdge[] = [];
      let after: string | null = null;
      do {
        const page: z.infer<typeof ReadGraphNodesResultSchema> = await call(READ_GRAPH_NODES_PATH, {
          kind: "story_cluster", limit: limits.readRecords, after, include_retired: true,
          edge_kinds: ["follows", "related"],
        }, ReadGraphNodesResultSchema);
        edges.push(...page.edges);
        after = page.next;
      } while (after !== null);
      return edges;
    },
    async writeProposals(runId, proposals, checkedIds) {
      // Batches are sized apart: the store counts a proposal once a run, whichever call sends or checks it first.
      const batches = inBatches(proposals, limits.batchRecords);
      const checked = inBatches(checkedIds, limits.batchRecords);
      const held: GraphProposal[] = [];
      for (let at = 0; at < Math.max(batches.length, checked.length); at++) {
        const reply = await call(WRITE_GRAPH_PROPOSALS_PATH,
          { run_id: runId, proposals: batches[at] ?? [], checked_ids: checked[at] ?? [] },
          WriteGraphProposalsResultSchema);
        refuseAny("proposal", reply.refused);
        held.push(...reply.proposals);
      }
      return held;
    },
    async retire({ ids, history_only_ids, month, expire_cold_months_before }) {
      const asked = [...ids.map(id => ({ id, stub: true })), ...history_only_ids.map(id => ({ id, stub: false }))];
      // Expiry goes with the last batch, and alone when nothing retires.
      const batches = asked.length === 0 ? [[]] : inBatches(asked, limits.batchRecords);
      const expired: string[] = [];
      for (const [index, batch] of batches.entries()) {
        const reply = await call(RETIRE_GRAPH_RECORDS_PATH, {
          ids: batch.filter(row => row.stub).map(row => row.id),
          history_only_ids: batch.filter(row => !row.stub).map(row => row.id),
          month, expire_cold_months_before: index === batches.length - 1 ? expire_cold_months_before : null,
        }, RetireGraphRecordsResultSchema);
        refuseAny("retirement", reply.refused);
        expired.push(...reply.expired_ids);
      }
      return expired;
    },
    async checkpoint(changeRetentionDays, changeMonths) {
      return call(CHECKPOINT_GRAPH_STORE_PATH,
        { change_retention_days: changeRetentionDays, change_months: changeMonths }, CheckpointGraphStoreResultSchema);
    },
  };
}
