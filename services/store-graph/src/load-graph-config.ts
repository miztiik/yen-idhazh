/** Which committed settings govern the graph store service? */
import { join } from "node:path";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { ListenerAddressSchema } from "@idhazh/serve-pipeline-apis/settings";
import { EdgeKindSchema, NODE_KINDS, NodeKindSchema } from "./declare-graph-contracts";

export const GRAPH_CONFIG_VERSION = "2026-12-27" as const;
export const GRAPH_CONFIG_PATH = "config/store-graph.json";

const ParentKindsSchema = z.array(NodeKindSchema).max(1);
const AllowedParentKindsSchema = z.strictObject({
  story: ParentKindsSchema, story_cluster: ParentKindsSchema, event: ParentKindsSchema, topic: ParentKindsSchema,
}).refine(
  rules => NODE_KINDS.every((kind, level) => rules[kind].every(parent => NODE_KINDS.indexOf(parent) === level + 1)),
  "a parent is the next level up",
);

export const GraphConfigSchema = z.strictObject({
  version: z.literal(GRAPH_CONFIG_VERSION),
  allowed_parent_kinds: AllowedParentKindsSchema,
  // Kinds a checkpoint requires to have exactly one parent.
  parent_required_kinds: z.array(NodeKindSchema),
  // Edge kinds a checkpoint requires to have no cycle.
  acyclic_kinds: z.array(EdgeKindSchema),
  max_batch_records: PositiveCountSchema.max(100_000),
  max_read_records: PositiveCountSchema.max(100_000),
  max_neighbourhood_depth: PositiveCountSchema.max(32),
  listener: ListenerAddressSchema,
  max_request_bytes: PositiveCountSchema.max(64 * 1024 * 1024),
  body_read_timeout_ms: PositiveCountSchema.max(2 ** 31 - 1),
}).refine(
  config => config.parent_required_kinds.every(kind => config.allowed_parent_kinds[kind].length > 0),
  { message: "a kind that requires a parent allows one", path: ["parent_required_kinds"] },
).meta({
  version: GRAPH_CONFIG_VERSION,
  readCompatibility: "current_only; the service and its settings change together",
  changelog: [{ version: GRAPH_CONFIG_VERSION, change: "Declare graph store settings." }],
});
export type GraphConfig = z.infer<typeof GraphConfigSchema>;

export async function loadGraphConfig(root: string): Promise<GraphConfig> {
  return GraphConfigSchema.parse(await Bun.file(join(root, GRAPH_CONFIG_PATH)).json());
}
