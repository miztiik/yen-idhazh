/** Encode safe trace-linked corpus outcomes without article content, paths or exception text. */
import { z } from "zod";
import { CloudEventSchema, createCloudEvent } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { CorpusObservationSchema } from "./declare-corpus-contracts";
import type { CorpusObservation } from "./declare-corpus-contracts";
import type { CorpusSettings } from "./load-corpus-settings";

// Event source identifies this instrument, never a configured network destination.
const CORPUS_EVENT_SOURCE = "urn:idhazh:harvest-corpus";
export const CorpusEventSchema = CloudEventSchema.safeExtend({
  source: z.literal(CORPUS_EVENT_SOURCE),
  type: z.literal("corpus_harvest_observed"),
  data: CorpusObservationSchema.required(),
});
export type CorpusEvent = z.infer<typeof CorpusEventSchema>;
const CorpusRefusalDataSchema = z.strictObject({
  code: z.enum(["INVALID_REQUEST", "REQUEST_TOO_LARGE", "WORK_ALREADY_ACCEPTED", "BODY_CLEANUP_FAILED", "TERMINAL_EVIDENCE_UNAVAILABLE"]),
  status: z.int().min(400).max(599),
});
const CorpusRefusalEventSchema = CloudEventSchema.safeExtend({
  source: z.literal(CORPUS_EVENT_SOURCE), type: z.literal("corpus_harvest_refused"), data: CorpusRefusalDataSchema,
});
const CorpusDiagnosticSchema = z.union([CorpusEventSchema, CorpusRefusalEventSchema]);
export type CorpusDiagnostic = z.infer<typeof CorpusDiagnosticSchema>;

export function createCorpusEvent(context: OperationMetadata, observation: CorpusObservation): CorpusEvent {
  return CorpusEventSchema.parse(createCloudEvent({
    source: CORPUS_EVENT_SOURCE, type: "corpus_harvest_observed", context, data: observation,
    parseData: raw => CorpusObservationSchema.parse(raw),
  }));
}

export function createCorpusRefusal(
  context: OperationMetadata, code: z.infer<typeof CorpusRefusalDataSchema>["code"], status: number,
) {
  return CorpusRefusalEventSchema.parse(createCloudEvent({
    source: CORPUS_EVENT_SOURCE, type: "corpus_harvest_refused", context,
    data: { code, status }, parseData: raw => CorpusRefusalDataSchema.parse(raw),
  }));
}

export function emitCorpusEvent(settings: CorpusSettings, event: CorpusDiagnostic, sink: (event: CorpusDiagnostic) => void) {
  const rank = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40 };
  const failed = event.type === "corpus_harvest_refused" || event.data.status === "failed";
  if (rank[failed ? "ERROR" : "INFO"] < rank[settings.logging.level]) return;
  if (Buffer.byteLength(JSON.stringify(event), "utf8") > settings.logging.max_event_bytes) {
    throw new Error("Corpus event exceeds the configured diagnostic byte limit");
  }
  sink(event);
}

export function readCorpusDiagnostic(raw: unknown): ApiDiagnostic<never, CorpusDiagnostic["data"]> {
  const event = CorpusDiagnosticSchema.safeParse(raw);
  if (!event.success) return { kind: "invalid" as const };
  return { kind: "native_event" as const, createEvent: () => event.data };
}
