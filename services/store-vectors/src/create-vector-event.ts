/** Which CloudEvents 1.0 envelopes report vector store opens, checkpoints, stale tables and refusals? */
import { z } from "zod";
import { CloudEventSchema, CountSchema, createCloudEvent, NonNegativeSchema } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { VectorRefusalCodeSchema } from "./declare-vector-contracts";

export const VECTOR_EVENT_SOURCE = "/services/store-vectors" as const;
export const VECTOR_EVENT_VERSION = "2026-12-27" as const;

const meta = {
  version: VECTOR_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [{ version: VECTOR_EVENT_VERSION, change: "Declare vector store open, checkpoint and failure events." }],
};

const DATA_SCHEMAS = {
  vector_store_opened: z.strictObject({
    tables: CountSchema,
    rows: CountSchema,
    stale: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  vector_table_stale: z.strictObject({ table: z.string().max(64) }).meta(meta),
  vector_store_checkpointed: z.strictObject({
    files: CountSchema,
    removed: CountSchema,
    written_rows: CountSchema,
    retired_rows: CountSchema,
    bytes: CountSchema,
    largest_file_bytes: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  store_vectors_failed: z.strictObject({
    code: VectorRefusalCodeSchema,
    status: z.int().min(400).max(599),
    // The service's own words for a refusal, never a row's values.
    detail: z.string().max(300).nullable(),
    // Error names, outermost first.
    cause: z.array(z.string().max(80)).max(4),
    duration_ms: NonNegativeSchema,
  }).meta(meta),
} as const;

export type VectorEventType = keyof typeof DATA_SCHEMAS;
export type VectorEventData<Type extends VectorEventType> = z.input<(typeof DATA_SCHEMAS)[Type]>;

const Envelope = CloudEventSchema.safeExtend({ source: z.literal(VECTOR_EVENT_SOURCE) });

export const VectorEventSchema = z.discriminatedUnion("type", [
  Envelope.safeExtend({ type: z.literal("vector_store_opened"), data: DATA_SCHEMAS.vector_store_opened }),
  Envelope.safeExtend({ type: z.literal("vector_table_stale"), data: DATA_SCHEMAS.vector_table_stale }),
  Envelope.safeExtend({ type: z.literal("vector_store_checkpointed"), data: DATA_SCHEMAS.vector_store_checkpointed }),
  Envelope.safeExtend({ type: z.literal("store_vectors_failed"), data: DATA_SCHEMAS.store_vectors_failed }),
]).meta(meta);
export type VectorEvent = z.infer<typeof VectorEventSchema>;

export function createVectorEvent<Type extends VectorEventType>(
  type: Type, context: OperationMetadata, data: VectorEventData<Type>,
): VectorEvent {
  return VectorEventSchema.parse(createCloudEvent({
    source: VECTOR_EVENT_SOURCE, type, context, data,
    parseData: value => DATA_SCHEMAS[type].parse(value),
  }));
}
