/** Create and decode native CloudEvents for the standardized data-delivery API. */
import { z } from "zod";
import {
  CloudEventSchema,
  createCloudEvent,
  OperationMetadataSchema,
  readCloudEvent,
  writeTraceContext,
} from "@idhazh/common-contracts";
import type { CloudEvent, OperationMetadata } from "@idhazh/common-contracts";
import { DeliveryPathSchema } from "@idhazh/data-delivery";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { DATA_DELIVERY_EVENT_SOURCE } from "./declare-event-source";
import type { GitDeliveryResult } from "./declare-delivery-contracts";

const EVENT_CONTRACT = {
  version: "2026-12-06",
  readCompatibility: "current_only; native standardized data-delivery CloudEvents",
  changelog: [
    { version: "2026-12-06", change: "Declare standardized data-delivery completion and failure CloudEvents." },
  ],
};

const StandardFailureCodeSchema = z.enum([
  "DATA_DELIVERY_BODY_TOO_LARGE",
  "DATA_DELIVERY_BODY_CLEANUP_FAILED",
  "DATA_DELIVERY_INVALID_REQUEST",
  "DATA_DELIVERY_INTEGRITY_REFUSED",
  "DATA_DELIVERY_FAILED",
]);
export const VerifiedDeliveryFailureCodeSchema = z.enum([
  "DATA_DELIVERY_STALE",
  "DATA_DELIVERY_LOST",
  "DATA_DELIVERY_PUSH_REFUSED",
]);
export type VerifiedDeliveryFailureCode = z.infer<typeof VerifiedDeliveryFailureCodeSchema>;
export const DataDeliveryFailureCodeSchema = StandardFailureCodeSchema.or(VerifiedDeliveryFailureCodeSchema);
export type DataDeliveryFailureCode = z.infer<typeof DataDeliveryFailureCodeSchema>;

export const DataDeliveryCompletedDataSchema = z.strictObject({
  status: z.enum(["landed", "already-on-main", "no-changes"]),
  commit: z.string().regex(/^[a-f0-9]{40,64}$/).nullable(),
  files: z.int().nonnegative(),
  paths: z.array(DeliveryPathSchema),
  duration_ms: z.number().finite().nonnegative(),
  context: OperationMetadataSchema,
}).meta(EVENT_CONTRACT);
export type DataDeliveryCompletedData = z.infer<typeof DataDeliveryCompletedDataSchema>;

const StandardFailureDataSchema = z.strictObject({
  code: StandardFailureCodeSchema,
  status: z.int().min(400).max(599),
  duration_ms: z.number().finite().nonnegative(),
});
const VerifiedFailureDataSchema = StandardFailureDataSchema.extend({
  code: VerifiedDeliveryFailureCodeSchema,
  status: z.literal(500),
  context: OperationMetadataSchema,
});
export const DataDeliveryFailedDataSchema = StandardFailureDataSchema.or(VerifiedFailureDataSchema).meta({
  version: "2026-12-07",
  readCompatibility: "accept original data-delivery failures and trace-bound verified batch failures",
  changelog: [
    { version: "2026-12-07", change: "Add trace-bound verified batch failures without changing ordinary failures." },
    ...EVENT_CONTRACT.changelog,
  ],
});
export type DataDeliveryFailedData = z.infer<typeof DataDeliveryFailedDataSchema>;

const DataDeliveryCompletedEventSchema = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(DATA_DELIVERY_EVENT_SOURCE),
  type: z.literal("data_delivery_completed"),
  data: DataDeliveryCompletedDataSchema,
}).refine(event => CloudEventSchema.safeParse(event).success, {
  message: "Delivery event must match the shared CloudEvents JSON profile",
}).refine(event => {
  const carrier = writeTraceContext(event.data.context);
  return event.traceparent === carrier.traceparent && event.tracestate === carrier.tracestate;
}, { path: ["traceparent"], message: "Delivery event carrier must match its receiving operation context" });

const DataDeliveryFailedEventSchema = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(DATA_DELIVERY_EVENT_SOURCE),
  type: z.literal("data_delivery_failed"),
  data: DataDeliveryFailedDataSchema,
}).refine(event => CloudEventSchema.safeParse(event).success, {
  message: "Delivery event must match the shared CloudEvents JSON profile",
}).refine(event => {
  if (!("context" in event.data)) return true;
  const carrier = writeTraceContext(event.data.context);
  return event.traceparent === carrier.traceparent && event.tracestate === carrier.tracestate;
}, { path: ["traceparent"], message: "Verified failure carrier must match its receiving operation context" });

export const DataDeliveryDiagnosticEventSchema = z.union([
  DataDeliveryCompletedEventSchema,
  DataDeliveryFailedEventSchema,
]);
export type DataDeliveryDiagnosticData = DataDeliveryCompletedData | DataDeliveryFailedData;
export type DataDeliveryDiagnosticEvent = CloudEvent<DataDeliveryDiagnosticData>;
export type DataDeliveryEventOutput = (event: DataDeliveryDiagnosticEvent) => void;

export function createDataDeliveryCompletedEvent(input: {
  context: OperationMetadata;
  result: GitDeliveryResult;
  duration_ms: number;
}) {
  return DataDeliveryCompletedEventSchema.parse(createCloudEvent({
    source: DATA_DELIVERY_EVENT_SOURCE,
    type: "data_delivery_completed",
    context: input.context,
    data: {
      status: input.result.status,
      commit: input.result.commit,
      files: input.result.files,
      paths: input.result.paths,
      duration_ms: input.duration_ms,
      context: input.context,
    },
    parseData: value => DataDeliveryCompletedDataSchema.parse(value),
  }));
}

export function createDataDeliveryFailedEvent(input: {
  context: OperationMetadata;
  code: DataDeliveryFailureCode;
  status: number;
  duration_ms: number;
}) {
  return DataDeliveryFailedEventSchema.parse(createCloudEvent({
    source: DATA_DELIVERY_EVENT_SOURCE,
    type: "data_delivery_failed",
    context: input.context,
    data: {
      code: input.code,
      status: input.status,
      duration_ms: input.duration_ms,
      ...(VerifiedDeliveryFailureCodeSchema.safeParse(input.code).success ? { context: input.context } : {}),
    },
    parseData: value => DataDeliveryFailedDataSchema.parse(value),
  }));
}

export function readDataDeliveryEvent(raw: unknown): DataDeliveryDiagnosticEvent {
  return DataDeliveryDiagnosticEventSchema.parse(readCloudEvent(raw, value => value));
}

export function readDataDeliveryDiagnostic(raw: unknown): ApiDiagnostic<never, DataDeliveryDiagnosticData> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { kind: "invalid" };
  if (!("specversion" in raw) || !("type" in raw)) return { kind: "invalid" };
  if (raw.type !== "data_delivery_completed" && raw.type !== "data_delivery_failed") {
    return { kind: "invalid" };
  }
  const parsed = DataDeliveryDiagnosticEventSchema.safeParse(raw);
  return parsed.success
    ? { kind: "native_event", createEvent: () => parsed.data }
    : { kind: "invalid" };
}
