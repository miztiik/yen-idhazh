/** Which CloudEvents 1.0 envelopes report snapshot loads, publications, warnings and refusals? */
import { z } from "zod";
import { CloudEventSchema, CountSchema, createCloudEvent, NonNegativeSchema } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { SnapshotIdSchema, StateRefusalCodeSchema } from "./declare-state-contracts";

export const STATE_EVENT_SOURCE = "/services/persist-state" as const;
export const STATE_EVENT_VERSION = "2026-12-27" as const;

const meta = {
  version: STATE_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [{ version: STATE_EVENT_VERSION, change: "Declare state snapshot load, publication and failure events." }],
};

const DATA_SCHEMAS = {
  state_snapshot_loaded: z.strictObject({
    head: SnapshotIdSchema.nullable(),
    base_snapshot_id: SnapshotIdSchema.nullable(),
    used_previous: z.boolean(),
    downloaded_bytes: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  state_snapshot_passed_over: z.strictObject({
    snapshot_id: SnapshotIdSchema,
    reason: z.enum(["MANIFEST_UNREADABLE", "ASSET_MISSING", "ASSET_CHANGED"]),
  }).meta(meta),
  state_download_above_warning: z.strictObject({
    downloaded_bytes: CountSchema,
    warn_bytes: CountSchema,
  }).meta(meta),
  state_snapshot_published: z.strictObject({
    snapshot_id: SnapshotIdSchema,
    base_snapshot_id: SnapshotIdSchema.nullable(),
    assets: CountSchema,
    uploaded: CountSchema,
    uploaded_bytes: CountSchema,
    deleted: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  state_cleanup_incomplete: z.strictObject({ failed: CountSchema }).meta(meta),
  persist_state_failed: z.strictObject({
    code: StateRefusalCodeSchema,
    status: z.int().min(400).max(599),
    // The service's own words for a refusal; never an upstream message, which can quote a signed URL.
    detail: z.string().max(200).nullable(),
    // Error names and HTTP statuses, outermost first.
    cause: z.array(z.string().max(80)).max(4),
    duration_ms: NonNegativeSchema,
  }).meta(meta),
} as const;

export type StateEventType = keyof typeof DATA_SCHEMAS;
export type StateEventData<Type extends StateEventType> = z.input<(typeof DATA_SCHEMAS)[Type]>;

const Envelope = CloudEventSchema.safeExtend({ source: z.literal(STATE_EVENT_SOURCE) });

export const StateEventSchema = z.discriminatedUnion("type", [
  Envelope.safeExtend({ type: z.literal("state_snapshot_loaded"), data: DATA_SCHEMAS.state_snapshot_loaded }),
  Envelope.safeExtend({ type: z.literal("state_snapshot_passed_over"), data: DATA_SCHEMAS.state_snapshot_passed_over }),
  Envelope.safeExtend({
    type: z.literal("state_download_above_warning"), data: DATA_SCHEMAS.state_download_above_warning,
  }),
  Envelope.safeExtend({ type: z.literal("state_snapshot_published"), data: DATA_SCHEMAS.state_snapshot_published }),
  Envelope.safeExtend({ type: z.literal("state_cleanup_incomplete"), data: DATA_SCHEMAS.state_cleanup_incomplete }),
  Envelope.safeExtend({ type: z.literal("persist_state_failed"), data: DATA_SCHEMAS.persist_state_failed }),
]).meta(meta);
export type StateEvent = z.infer<typeof StateEventSchema>;

export function createStateEvent<Type extends StateEventType>(
  type: Type, context: OperationMetadata, data: StateEventData<Type>,
): StateEvent {
  return StateEventSchema.parse(createCloudEvent({
    source: STATE_EVENT_SOURCE, type, context, data,
    parseData: value => DATA_SCHEMAS[type].parse(value),
  }));
}
