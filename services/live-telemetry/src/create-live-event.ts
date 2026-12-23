/** Which CloudEvents 1.0 envelopes report snapshot publications, skipped inputs, run records and refusals? */
import { z } from "zod";
import {
  CloudEventSchema, CommitShaSchema, CountSchema, createCloudEvent, DateStampSchema, NonNegativeSchema, readCloudEvent,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { LIVE_EVENT_SOURCE } from "./declare-event-source";
import {
  LiveRefusalCodeSchema, LiveSnapshotReportSchema, RecordDeliverySchema, RecordLiveRunResultSchema,
} from "./declare-live-contracts";
import type { LiveConfig } from "./load-live-config";

export const LIVE_EVENT_VERSION = "2026-12-23" as const;
/** Paths one skipped-input event names; the count says how many there were. */
export const SKIPPED_PATHS_NAMED = 20;

const meta = {
  version: LIVE_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [{ version: LIVE_EVENT_VERSION, change: "Declare live telemetry publication, record and failure events." }],
};

const Envelope = CloudEventSchema.safeExtend({ source: z.literal(LIVE_EVENT_SOURCE) });
const report = LiveSnapshotReportSchema.shape;

export const LiveDeliveryNamedDataSchema = z.strictObject({
  reusable: z.boolean(),
  duration_ms: NonNegativeSchema,
}).meta(meta);

export const LiveSnapshotPublishedDataSchema = z.strictObject({
  status: report.status,
  commit_sha: report.commit_sha,
  ledger_count: report.ledger_count,
  file_count: report.file_count,
  ledgers_changed: report.ledgers_changed,
  rows_packed: report.rows_packed,
  bytes_packed: report.bytes_packed,
  set_aside_count: report.set_aside_count,
  failed_ledger_count: report.failed_ledger_count,
  key_named: z.boolean(),
  duration_ms: NonNegativeSchema,
}).meta(meta);

export const LiveInputSkippedDataSchema = z.strictObject({
  ledger: z.string().min(1).max(64),
  day: DateStampSchema.nullable(),
  reason: z.enum(["unreadable_index", "unreadable_raw_file", "day_not_settled"]),
  count: CountSchema,
  paths: z.array(z.string().max(512)).max(SKIPPED_PATHS_NAMED),
}).meta(meta);

export const LiveRecordFinishedDataSchema = z.strictObject({
  date: DateStampSchema,
  workflow_run_id: CountSchema,
  status: RecordLiveRunResultSchema.shape.status,
  delivery_status: RecordDeliverySchema.shape.status.nullable(),
  commit: CommitShaSchema.nullable(),
  duration_ms: NonNegativeSchema,
}).meta(meta);

export const LiveFailedDataSchema = z.strictObject({
  code: LiveRefusalCodeSchema,
  status: z.int().min(400).max(599),
  /** Error names and typed codes, outermost first; never a message, which can quote data. */
  cause: z.array(z.string().max(80)).max(4),
  duration_ms: NonNegativeSchema,
}).meta(meta);

const DATA_SCHEMAS = {
  live_delivery_named: LiveDeliveryNamedDataSchema,
  live_snapshot_published: LiveSnapshotPublishedDataSchema,
  live_snapshot_input_skipped: LiveInputSkippedDataSchema,
  live_run_record_finished: LiveRecordFinishedDataSchema,
  live_telemetry_failed: LiveFailedDataSchema,
} as const;

export const LiveDiagnosticEventSchema = z.discriminatedUnion("type", [
  Envelope.safeExtend({ type: z.literal("live_delivery_named"), data: LiveDeliveryNamedDataSchema }),
  Envelope.safeExtend({ type: z.literal("live_snapshot_published"), data: LiveSnapshotPublishedDataSchema }),
  Envelope.safeExtend({ type: z.literal("live_snapshot_input_skipped"), data: LiveInputSkippedDataSchema }),
  Envelope.safeExtend({ type: z.literal("live_run_record_finished"), data: LiveRecordFinishedDataSchema }),
  Envelope.safeExtend({ type: z.literal("live_telemetry_failed"), data: LiveFailedDataSchema }),
]).meta(meta);
export type LiveDiagnosticEvent = z.infer<typeof LiveDiagnosticEventSchema>;
export type LiveEventType = keyof typeof DATA_SCHEMAS;
export type LiveEventData<Type extends LiveEventType> = z.input<(typeof DATA_SCHEMAS)[Type]>;

const LEVELS: Readonly<Record<LiveConfig["logging"]["level"], number>> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40 };
const DELIVERED = new Set<string | null>([null, "landed", "already-on-main", "no-changes"]);

function levelOf(event: LiveDiagnosticEvent): number {
  if (event.type === "live_telemetry_failed") return LEVELS.ERROR;
  if (event.type === "live_snapshot_input_skipped") return LEVELS.WARNING;
  if (event.type === "live_run_record_finished" && !DELIVERED.has(event.data.delivery_status)) return LEVELS.ERROR;
  return LEVELS.INFO;
}

export function createLiveEvent<Type extends LiveEventType>(
  type: Type, context: OperationMetadata, data: LiveEventData<Type>,
): LiveDiagnosticEvent {
  return LiveDiagnosticEventSchema.parse(createCloudEvent({
    source: LIVE_EVENT_SOURCE, type, context, data,
    parseData: value => DATA_SCHEMAS[type].parse(value),
  }));
}

export function readLiveDiagnosticEvent(raw: unknown): LiveDiagnosticEvent {
  return LiveDiagnosticEventSchema.parse(readCloudEvent(raw, value => value));
}

/** Drops events below the configured level or over its byte bound. */
export function writeLiveEvent(
  logging: LiveConfig["logging"], write: (event: LiveDiagnosticEvent) => void, event: LiveDiagnosticEvent,
): void {
  if (levelOf(event) < LEVELS[logging.level]) return;
  if (Buffer.byteLength(JSON.stringify(event), "utf8") <= logging.max_event_bytes) write(event);
}
