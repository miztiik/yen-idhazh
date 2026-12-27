/** What does the graph store hold, and what may a caller ask its API? */
import { z } from "zod";
import { CountSchema, MonthStampSchema, RelPathSchema } from "@idhazh/common-contracts";

export const GRAPH_CONTRACT_VERSION = "2026-12-27" as const;

const meta = (change: string, readCompatibility = "current_only; the callers and the API change together") => ({
  version: GRAPH_CONTRACT_VERSION,
  readCompatibility,
  changelog: [{ version: GRAPH_CONTRACT_VERSION, change }],
});
const STORED = "current_only; a later shape change ships a reader or a migration for this one in the same commit";

/** Lowest level first: a parent is the next level up. */
export const NODE_KINDS = ["story", "story_cluster", "event", "topic"] as const;
export const NodeKindSchema = z.enum(NODE_KINDS);
export type NodeKind = z.infer<typeof NodeKindSchema>;
export const EDGE_KINDS = ["member_of", "follows", "related"] as const;
export const EdgeKindSchema = z.enum(EDGE_KINDS);
export type EdgeKind = z.infer<typeof EdgeKindSchema>;
export const WEIGHT_KINDS = ["cosine", "join_probability", "relation"] as const;
export const NODE_STATES = ["emerging", "active", "fading", "dormant"] as const;
export const CHANGE_OPS = [
  "create", "join", "follow", "relate", "retract", "merge", "split", "reassign", "rename", "dormant", "recover",
] as const;
export const PROPOSAL_KINDS = ["merge", "split"] as const;

export const GraphIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/);
// One spelling in the database, so instants compare as text.
export const InstantSchema = z.iso.datetime().overwrite(value => new Date(value).toISOString());
export const CalendarMonthSchema = MonthStampSchema.refine(
  month => Number(month.slice(5)) >= 1 && Number(month.slice(5)) <= 12, "not a calendar month",
);
const JsonObjectSchema = z.record(z.string().max(128), z.json());
const VersionTagSchema = z.string().min(1).max(64);

export const GraphNodeSchema = z.strictObject({
  id: GraphIdSchema,
  kind: NodeKindSchema,
  name: z.string().max(1024).nullable(),
  props: JsonObjectSchema,
  state: z.enum(NODE_STATES).nullable(),
  created_at: InstantSchema,
  last_report_at: InstantSchema.nullable(),
  retired_at: InstantSchema.nullable(),
  cold_month: CalendarMonthSchema.nullable(),
}).refine(node => node.cold_month === null || node.retired_at !== null, {
  message: "only a retired node has a cold month", path: ["cold_month"],
}).meta(meta("Declare graph nodes.", STORED));
export type GraphNode = z.infer<typeof GraphNodeSchema>;

const EdgeShape = {
  kind: EdgeKindSchema,
  source_id: GraphIdSchema,
  target_id: GraphIdSchema,
  weight: z.number().finite().nullable(),
  weight_kind: z.enum(WEIGHT_KINDS).nullable(),
  weight_version: VersionTagSchema.nullable(),
  evidence: JsonObjectSchema,
  created_at: InstantSchema,
  retired_at: InstantSchema.nullable(),
};

function checkWeight(edge: z.infer<z.ZodObject<typeof EdgeShape>>, ctx: z.RefinementCtx): void {
  const refuse = (message: string) => ctx.addIssue({ code: "custom", message, path: ["weight"] });
  const given = [edge.weight, edge.weight_kind, edge.weight_version].filter(value => value !== null).length;
  if (given !== 0 && given !== 3) refuse("a weight names its kind and version");
  if (edge.kind === "member_of" ? edge.weight_kind === "relation" : edge.weight_kind !== "relation") {
    refuse("member_of weighs a join score; follows and related weigh a relation");
  }
  if (edge.weight_kind === "join_probability" && edge.weight !== null && (edge.weight < 0 || edge.weight > 1)) {
    refuse("a join probability is between 0 and 1");
  }
}

/** An edge as a caller writes it; the store derives its id from source, target and kind. */
export const GraphEdgeInputSchema = z.strictObject(EdgeShape).superRefine(checkWeight)
  .meta(meta("Declare graph edge writes."));
export type GraphEdgeInput = z.infer<typeof GraphEdgeInputSchema>;
export const GraphEdgeSchema = z.strictObject({ id: z.uuid(), ...EdgeShape }).superRefine(checkWeight)
  .meta(meta("Declare graph edges.", STORED));
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const GraphAliasSchema = z.strictObject({
  old_id: GraphIdSchema,
  new_id: GraphIdSchema,
  created_at: InstantSchema,
}).meta(meta("Declare graph aliases.", STORED));
export type GraphAlias = z.infer<typeof GraphAliasSchema>;

const ChangeShape = {
  change_id: GraphIdSchema,
  op: z.enum(CHANGE_OPS),
  level: NodeKindSchema,
  subject_id: GraphIdSchema,
  from_ids: z.array(GraphIdSchema).max(10_000),
  to_ids: z.array(GraphIdSchema).max(10_000),
  weight: z.number().finite().nullable(),
  evidence: JsonObjectSchema,
  reason: z.string().min(1).max(1024),
  rule_version: VersionTagSchema,
  decided_at: InstantSchema,
};
export const GraphChangeSchema = z.strictObject(ChangeShape).meta(meta("Declare graph changes.", STORED));
export type GraphChange = z.infer<typeof GraphChangeSchema>;
/** One line of a month file of older changes. */
export const FiledGraphChangeSchema = z.strictObject({
  version: z.literal(GRAPH_CONTRACT_VERSION), ...ChangeShape,
}).meta(meta("Declare the month files of older graph changes.", STORED));

export const GraphProposalSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(PROPOSAL_KINDS),
  node_ids: z.array(GraphIdSchema).min(1).max(1000),
  first_seen_at: InstantSchema,
  agreeing_runs: z.int().positive(),
}).meta(meta("Declare merge and split proposals.", STORED));
export type GraphProposal = z.infer<typeof GraphProposalSchema>;

const Version = z.literal(GRAPH_CONTRACT_VERSION);

export const GraphCountsSchema = z.strictObject({
  // Live nodes and active edges; stubs are counted as retired_nodes.
  nodes: z.strictObject({ story: CountSchema, story_cluster: CountSchema, event: CountSchema, topic: CountSchema }),
  edges: z.strictObject({ member_of: CountSchema, follows: CountSchema, related: CountSchema }),
  retired_nodes: CountSchema,
  aliases: CountSchema,
  changes: CountSchema,
  proposals: CountSchema,
});
export type GraphCounts = z.infer<typeof GraphCountsSchema>;

export const RecordRefusalCodeSchema = z.enum([
  "UNKNOWN_ID", "UNKNOWN_ENDPOINT", "SELF_EDGE", "PARENT_KIND", "LINK_KIND", "SECOND_PARENT", "KIND_CHANGED",
  "ID_ALIASED", "SELF_ALIAS", "ALIAS_CYCLE", "ALIAS_KIND", "HAS_MEMBERS", "HAS_LIVE_MEMBERS", "RETIRED_PARENT",
  "CHANGE_ID_TAKEN",
]);
export type RecordRefusalCode = z.infer<typeof RecordRefusalCodeSchema>;
/** A record of a batch the database refused, by its position in the request; the rest of the batch is written. */
export const RefusedRecordSchema = z.strictObject({
  index: CountSchema, id: GraphIdSchema, code: RecordRefusalCodeSchema,
});
export type RefusedRecord = z.infer<typeof RefusedRecordSchema>;

export const OpenGraphStoreRequestSchema = z.strictObject({ version: Version, directory: RelPathSchema })
  .meta(meta("Declare opening a graph store."));
export const OpenGraphStoreResultSchema = z.strictObject({
  version: Version,
  // True when the directory held no graph.sqlite.
  started_empty: z.boolean(),
  counts: GraphCountsSchema,
}).meta(meta("Declare opening a graph store."));

// Each node once: the store orders a batch by level, so a second copy could not say which one wins.
export const UpsertGraphNodesRequestSchema = z.strictObject({ version: Version, nodes: z.array(GraphNodeSchema) })
  .refine(request => new Set(request.nodes.map(node => node.id)).size === request.nodes.length,
    { message: "each node id appears once", path: ["nodes"] })
  .meta(meta("Declare node upserts."));
export const UpsertGraphEdgesRequestSchema = z.strictObject({ version: Version, edges: z.array(GraphEdgeInputSchema) })
  .meta(meta("Declare edge upserts."));
export const UpsertGraphRecordsResultSchema = z.strictObject({
  version: Version, written: z.array(GraphIdSchema), refused: z.array(RefusedRecordSchema),
}).meta(meta("Declare upsert replies."));

export const ResolvedIdSchema = z.strictObject({
  id: GraphIdSchema,
  // A merged id answers its heir, even after the heir has left. Null when the store knows neither.
  current_id: GraphIdSchema.nullable(),
});
export type ResolvedId = z.infer<typeof ResolvedIdSchema>;
export const WriteGraphAliasesRequestSchema = z.strictObject({ version: Version, aliases: z.array(GraphAliasSchema) })
  .meta(meta("Declare alias writes."));
export const WriteGraphAliasesResultSchema = z.strictObject({
  version: Version, written: z.array(ResolvedIdSchema), refused: z.array(RefusedRecordSchema),
}).meta(meta("Declare alias writes."));
export const ResolveGraphIdsRequestSchema = z.strictObject({ version: Version, ids: z.array(GraphIdSchema) })
  .meta(meta("Declare id resolution."));
export const ResolveGraphIdsResultSchema = z.strictObject({ version: Version, ids: z.array(ResolvedIdSchema) })
  .meta(meta("Declare id resolution."));

// Outgoing edges of these kinds come back with the nodes, so a caller can rebuild the tree page by page.
const OutgoingKindsSchema = z.array(EdgeKindSchema).max(EDGE_KINDS.length).default([]);
export const ReadGraphNodesRequestSchema = z.union([
  z.strictObject({ version: Version, ids: z.array(GraphIdSchema), edge_kinds: OutgoingKindsSchema }),
  z.strictObject({
    version: Version,
    kind: NodeKindSchema,
    limit: z.int().positive(),
    after: GraphIdSchema.nullable().default(null),
    include_retired: z.boolean().default(false),
    edge_kinds: OutgoingKindsSchema,
  }),
]).meta(meta("Declare node reads."));
export type ReadGraphNodesRequest = z.infer<typeof ReadGraphNodesRequestSchema>;
export const ReadGraphNodesResultSchema = z.strictObject({
  version: Version,
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  missing: z.array(GraphIdSchema),
  // Pass as `after` for the next page of a kind read.
  next: GraphIdSchema.nullable(),
}).meta(meta("Declare node reads."));

export const ReadGraphNeighbourhoodRequestSchema = z.strictObject({
  version: Version,
  id: GraphIdSchema,
  edge_kinds: z.array(EdgeKindSchema).min(1).max(EDGE_KINDS.length),
  depth: z.int().positive(),
  // "out" follows source to target (parents, earlier clusters); "in" is the reverse (members).
  direction: z.enum(["in", "out", "both"]).default("both"),
  limit: z.int().positive(),
}).meta(meta("Declare neighbourhood reads."));
export type ReadGraphNeighbourhoodRequest = z.infer<typeof ReadGraphNeighbourhoodRequestSchema>;
export const ReadGraphNeighbourhoodResultSchema = z.strictObject({
  version: Version,
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  truncated: z.boolean(),
}).meta(meta("Declare neighbourhood reads."));

export const RecordGraphChangesRequestSchema = z.strictObject({ version: Version, changes: z.array(GraphChangeSchema) })
  .meta(meta("Declare change records."));
export const RecordGraphChangesResultSchema = z.strictObject({
  version: Version, recorded: z.array(GraphIdSchema), refused: z.array(RefusedRecordSchema),
}).meta(meta("Declare change records."));
const ChangeCursorSchema = z.strictObject({ decided_at: InstantSchema, change_id: GraphIdSchema });
export const ReadGraphChangesRequestSchema = z.strictObject({
  version: Version,
  since: InstantSchema,
  until: InstantSchema.nullable().default(null),
  after: ChangeCursorSchema.nullable().default(null),
  limit: z.int().positive(),
}).meta(meta("Declare change reads."));
export type ReadGraphChangesRequest = z.infer<typeof ReadGraphChangesRequestSchema>;
export const ReadGraphChangesResultSchema = z.strictObject({
  version: Version, changes: z.array(GraphChangeSchema), next: ChangeCursorSchema.nullable(),
}).meta(meta("Declare change reads."));

// One workflow run, the same on every attempt of it (GITHUB_RUN_ID), so a retry counts once.
const RunIdentitySchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
export const WriteGraphProposalsRequestSchema = z.strictObject({
  version: Version,
  run_id: RunIdentitySchema,
  proposals: z.array(z.strictObject({
    kind: z.enum(PROPOSAL_KINDS), node_ids: z.array(GraphIdSchema).min(1).max(1000),
  })),
  // The nodes this run checked again: a held proposal naming one of them that the run did not send is dropped.
  checked_ids: z.array(GraphIdSchema),
}).meta(meta("Declare proposal writes."));
export type WriteGraphProposalsRequest = z.infer<typeof WriteGraphProposalsRequestSchema>;
export const WriteGraphProposalsResultSchema = z.strictObject({
  version: Version,
  proposals: z.array(GraphProposalSchema),
  // Held proposals this call checked and did not send: the checkpoint drops those no later call of the run sends.
  unseen: z.array(z.uuid()),
  refused: z.array(RefusedRecordSchema),
}).meta(meta("Declare proposal writes."));

export const RetireGraphRecordsRequestSchema = z.strictObject({
  version: Version,
  // Retired into `month` as stubs.
  ids: z.array(GraphIdSchema),
  // Dormant events too small for a signature: nothing can find them again, so they keep only their history.
  history_only_ids: z.array(GraphIdSchema).default([]),
  month: CalendarMonthSchema,
  // Stubs filed in an earlier cold month are removed; their signatures are gone by then.
  expire_cold_months_before: CalendarMonthSchema.nullable().default(null),
}).refine(request => {
  const stubbed = new Set(request.ids);
  return request.history_only_ids.every(id => !stubbed.has(id));
}, { message: "an id is retired one way", path: ["history_only_ids"] }).meta(meta("Declare cold retirement."));
export type RetireGraphRecordsRequest = z.infer<typeof RetireGraphRecordsRequestSchema>;
export const RetireCountsSchema = z.strictObject({
  retired: CountSchema, removed_nodes: CountSchema, removed_edges: CountSchema, expired_stubs: CountSchema,
});
export type RetireCounts = z.infer<typeof RetireCountsSchema>;
export const RetireGraphRecordsResultSchema = z.strictObject({
  version: Version, counts: RetireCountsSchema, refused: z.array(RefusedRecordSchema),
}).meta(meta("Declare cold retirement."));

export const CheckpointGraphStoreRequestSchema = z.strictObject({
  version: Version,
  // Older changes move to one file per UTC month, and whole months past change_months are deleted.
  change_retention_days: z.int().positive().max(3660),
  change_months: z.int().positive().max(1200),
}).meta(meta("Declare the graph checkpoint."));
export type CheckpointGraphStoreRequest = z.infer<typeof CheckpointGraphStoreRequestSchema>;
export const GraphViolationSchema = z.strictObject({
  rule: z.enum(["MISSING_PARENT", "PARENT_KIND", "DANGLING_EDGE", "CYCLE", "RETIRED_PARENT"]),
  id: GraphIdSchema.nullable(),
});
export type GraphViolation = z.infer<typeof GraphViolationSchema>;
export const CheckpointGraphStoreResultSchema = z.strictObject({
  version: Version,
  integrity: z.enum(["valid", "invalid"]),
  // At most 100; violation_count is the full number.
  violations: z.array(GraphViolationSchema).max(100),
  violation_count: CountSchema,
  // Null when invalid: nothing in the directory changed.
  file: z.literal("graph.sqlite").nullable(),
  // Every month file the snapshot holds now; empty when invalid.
  change_files: z.array(z.string()),
  // Month files this checkpoint deleted.
  removed_files: z.array(z.string()),
  counts: GraphCountsSchema,
}).meta(meta("Declare the graph checkpoint."));

export const GraphRefusalCodeSchema = z.enum([
  "GRAPH_INVALID_REQUEST",
  "GRAPH_BODY_TOO_LARGE",
  "GRAPH_UNKNOWN_ID",
  "GRAPH_NOT_OPEN",
  "GRAPH_DIRECTORY_MISSING",
  "GRAPH_UNUSABLE",
  "GRAPH_HISTORY_MISSING",
  "GRAPH_OPERATION_FAILED",
  "GRAPH_STARTUP_FAILED",
]);
export type GraphRefusalCode = z.infer<typeof GraphRefusalCodeSchema>;
export const GraphRefusalSchema = z.strictObject({
  version: Version, status: z.literal("refused"), code: GraphRefusalCodeSchema,
}).meta(meta("Declare safe refusals."));
export const GraphHealthSchema = z.strictObject({
  version: Version, status: z.literal("ok"), store_open: z.boolean(),
}).meta(meta("Declare health."));
export const GraphReadySchema = z.strictObject({
  event: z.literal("graph_api_ready"),
  pid: z.int().positive(),
  port: z.int().positive().max(65535),
}).meta(meta("Declare the ready line of the graph store listener."));
