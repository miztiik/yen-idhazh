/** Which CloudEvents 1.0 envelopes report publication decisions, refusals and unusable evidence? */
import { z } from "zod";
import {
  CloudEventSchema, CommitShaSchema, createCloudEvent, NonNegativeSchema, PagesDecisionReasonSchema, readCloudEvent,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { PAGES_EVENT_SOURCE } from "./declare-event-source";
import { PagesRefusalCodeSchema } from "./declare-publication-contracts";
import type { PagesConfig } from "./load-pages-config";

export const PAGES_EVENT_VERSION = "2026-12-23" as const;

const meta = {
  version: PAGES_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [{ version: PAGES_EVENT_VERSION, change: "Declare publication decision, failure and evidence events." }],
};

const Envelope = CloudEventSchema.safeExtend({ source: z.literal(PAGES_EVENT_SOURCE) });

export const PagesDecidedDataSchema = z.strictObject({
  publish: z.boolean(),
  ref: CommitShaSchema,
  reason_code: PagesDecisionReasonSchema,
  evidence_conclusion: z.enum(["success", "not_verified", "blocked"]).nullable(),
  checked: CommitShaSchema.nullable(),
  deployed: CommitShaSchema.nullable(),
  duration_ms: NonNegativeSchema,
}).meta(meta);

export const PagesFailedDataSchema = z.strictObject({
  code: PagesRefusalCodeSchema,
  status: z.int().min(400).max(599),
  http_status: z.int().min(100).max(599).nullable(),
  duration_ms: NonNegativeSchema,
}).meta(meta);

export const PagesUnusableEvidenceDataSchema = z.strictObject({
  reason: z.enum(["anchor_unavailable", "corpus_config_invalid"]),
  commit: CommitShaSchema,
}).meta(meta);

const DATA_SCHEMAS = {
  pages_publication_decided: PagesDecidedDataSchema,
  pages_publication_failed: PagesFailedDataSchema,
  pages_publication_evidence_unusable: PagesUnusableEvidenceDataSchema,
} as const;

export const PagesDiagnosticEventSchema = z.discriminatedUnion("type", [
  Envelope.safeExtend({ type: z.literal("pages_publication_decided"), data: PagesDecidedDataSchema }),
  Envelope.safeExtend({ type: z.literal("pages_publication_failed"), data: PagesFailedDataSchema }),
  Envelope.safeExtend({ type: z.literal("pages_publication_evidence_unusable"), data: PagesUnusableEvidenceDataSchema }),
]).meta(meta);
export type PagesDiagnosticEvent = z.infer<typeof PagesDiagnosticEventSchema>;
export type PagesEventType = keyof typeof DATA_SCHEMAS;
export type PagesEventData<Type extends PagesEventType> = z.input<(typeof DATA_SCHEMAS)[Type]>;

const LEVELS: Readonly<Record<PagesConfig["logging"]["level"], number>> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40 };
const EVENT_LEVELS: Readonly<Record<PagesEventType, number>> = {
  pages_publication_decided: LEVELS.INFO,
  pages_publication_failed: LEVELS.ERROR,
  pages_publication_evidence_unusable: LEVELS.WARNING,
};

export function createPagesEvent<Type extends PagesEventType>(
  type: Type, context: OperationMetadata, data: PagesEventData<Type>,
): PagesDiagnosticEvent {
  return PagesDiagnosticEventSchema.parse(createCloudEvent({
    source: PAGES_EVENT_SOURCE, type, context, data,
    parseData: value => DATA_SCHEMAS[type].parse(value),
  }));
}

export function readPagesDiagnosticEvent(raw: unknown): PagesDiagnosticEvent {
  return PagesDiagnosticEventSchema.parse(readCloudEvent(raw, value => value));
}

/** Drops events below the configured level or over its byte bound. */
export function writePagesEvent(
  logging: PagesConfig["logging"], write: (event: PagesDiagnosticEvent) => void, event: PagesDiagnosticEvent,
): void {
  if (EVENT_LEVELS[event.type] < LEVELS[logging.level]) return;
  if (Buffer.byteLength(JSON.stringify(event), "utf8") <= logging.max_event_bytes) write(event);
}
