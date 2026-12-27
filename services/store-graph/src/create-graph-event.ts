/** Which CloudEvents 1.0 envelopes report graph store opens, writes, checkpoints and refusals? */
import { z } from "zod";
import { CloudEventSchema, CountSchema, createCloudEvent, NonNegativeSchema } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { GraphRefusalCodeSchema } from "./declare-graph-contracts";

export const GRAPH_EVENT_SOURCE = "/services/store-graph" as const;
export const GRAPH_EVENT_VERSION = "2026-12-27" as const;

const meta = {
  version: GRAPH_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [{ version: GRAPH_EVENT_VERSION, change: "Declare graph store open, write, checkpoint and failure events." }],
};

const DATA_SCHEMAS = {
  graph_store_opened: z.strictObject({
    started_empty: z.boolean(),
    nodes: CountSchema,
    edges: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  graph_records_written: z.strictObject({
    operation: z.enum([
      "upsert_nodes", "upsert_edges", "write_aliases", "record_changes", "write_proposals", "retire_records",
    ]),
    written: CountSchema,
    refused: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  graph_store_checkpointed: z.strictObject({
    integrity: z.enum(["valid", "invalid"]),
    violation_count: CountSchema,
    change_files: CountSchema,
    removed_files: CountSchema,
    bytes: CountSchema.nullable(),
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  store_graph_failed: z.strictObject({
    code: GraphRefusalCodeSchema,
    status: z.int().min(400).max(599),
    // The service's own words and field paths; never a value a caller sent.
    detail: z.string().max(200).nullable(),
    // Error names and SQLite codes, outermost first.
    cause: z.array(z.string().max(80)).max(4),
    duration_ms: NonNegativeSchema,
  }).meta(meta),
} as const;

export type GraphEventType = keyof typeof DATA_SCHEMAS;
export type GraphEventData<Type extends GraphEventType> = z.input<(typeof DATA_SCHEMAS)[Type]>;

const Envelope = CloudEventSchema.safeExtend({ source: z.literal(GRAPH_EVENT_SOURCE) });

export const GraphEventSchema = z.discriminatedUnion("type", [
  Envelope.safeExtend({ type: z.literal("graph_store_opened"), data: DATA_SCHEMAS.graph_store_opened }),
  Envelope.safeExtend({ type: z.literal("graph_records_written"), data: DATA_SCHEMAS.graph_records_written }),
  Envelope.safeExtend({ type: z.literal("graph_store_checkpointed"), data: DATA_SCHEMAS.graph_store_checkpointed }),
  Envelope.safeExtend({ type: z.literal("store_graph_failed"), data: DATA_SCHEMAS.store_graph_failed }),
]).meta(meta);
export type GraphEvent = z.infer<typeof GraphEventSchema>;

export function createGraphEvent<Type extends GraphEventType>(
  type: Type, context: OperationMetadata, data: GraphEventData<Type>,
): GraphEvent {
  return GraphEventSchema.parse(createCloudEvent({
    source: GRAPH_EVENT_SOURCE, type, context, data,
    parseData: value => DATA_SCHEMAS[type].parse(value),
  }));
}
