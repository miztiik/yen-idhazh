/** Which safe CloudEvents 1.0 envelopes report Top stories selection outcomes and failures? */
import { z } from "zod";
import {
  AccountingDaySchema,
  CloudEventSchema,
  CountSchema,
  createCloudEvent,
  NonNegativeSchema,
  readCloudEvent,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { TOP_STORIES_EVENT_SOURCE } from "./declare-event-source";
import type { TopStoriesServiceConfig } from "./load-top-stories-config";

export const TOP_STORIES_EVENT_VERSION = "2026-12-05" as const;

const diagnosticContractMeta = {
  version: TOP_STORIES_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [
    {
      version: TOP_STORIES_EVENT_VERSION,
      change: "Declare safe Top stories selection completion and failure events with multi-outlet and cap-tax counts.",
    },
  ],
};

export const TopStoriesFailureCodeSchema = z.enum([
  "TOP_STORIES_INVALID_REQUEST",
  "TOP_STORIES_BODY_TOO_LARGE",
  "TOP_STORIES_LIMIT_EXCEEDED",
  "TOP_STORIES_SELECTION_FAILED",
  "TOP_STORIES_BODY_CLEANUP_FAILED",
]);
export type TopStoriesFailureCode = z.infer<typeof TopStoriesFailureCodeSchema>;

const NativeEnvelopeSchema = CloudEventSchema.safeExtend({
  source: z.literal(TOP_STORIES_EVENT_SOURCE),
});

export const TopStoriesCompletedDataSchema = z.strictObject({
  date: AccountingDaySchema,
  item_count: CountSchema,
  cluster_count: CountSchema,
  candidate_count: CountSchema,
  selected_count: CountSchema,
  real_reason_count: CountSchema,
  from_yesterday_count: CountSchema,
  eligible_multi_outlet_clusters: CountSchema,
  selected_multi_outlet_clusters: CountSchema,
  capped_above_cutoff_count: CountSchema,
  under_leading_min: z.boolean(),
  duration_ms: NonNegativeSchema,
}).meta(diagnosticContractMeta);
export type TopStoriesCompletedData = z.infer<typeof TopStoriesCompletedDataSchema>;

export const TopStoriesFailedDataSchema = z.strictObject({
  code: TopStoriesFailureCodeSchema,
  status: z.int().min(400).max(599),
  duration_ms: NonNegativeSchema,
}).meta(diagnosticContractMeta);
export type TopStoriesFailedData = z.infer<typeof TopStoriesFailedDataSchema>;

export const TopStoriesCompletedEventSchema = NativeEnvelopeSchema.safeExtend({
  type: z.literal("top_stories_selection_completed"),
  data: TopStoriesCompletedDataSchema,
});

export const TopStoriesFailedEventSchema = NativeEnvelopeSchema.safeExtend({
  type: z.literal("top_stories_selection_failed"),
  data: TopStoriesFailedDataSchema,
});

export const TopStoriesDiagnosticEventSchema = z.discriminatedUnion("type", [
  TopStoriesCompletedEventSchema,
  TopStoriesFailedEventSchema,
]).meta(diagnosticContractMeta);
export type TopStoriesDiagnosticEvent = z.infer<typeof TopStoriesDiagnosticEventSchema>;
export type TopStoriesDiagnosticData = TopStoriesDiagnosticEvent["data"];
export type TopStoriesEventOutput = (event: TopStoriesDiagnosticEvent) => void;

const LOG_LEVEL_RANK: Readonly<Record<TopStoriesServiceConfig["logging"]["level"], number>> = {
  DEBUG: 10,
  INFO: 20,
  WARNING: 30,
  ERROR: 40,
};

export function shouldEmitTopStoriesEvent(
  configuredLevel: TopStoriesServiceConfig["logging"]["level"],
  event: TopStoriesDiagnosticEvent,
): boolean {
  const eventLevel = event.type === "top_stories_selection_failed" ? "ERROR" : "INFO";
  return LOG_LEVEL_RANK[eventLevel] >= LOG_LEVEL_RANK[configuredLevel];
}

export function createTopStoriesCompletedEvent(
  input: { context: OperationMetadata } & TopStoriesCompletedData,
): z.infer<typeof TopStoriesCompletedEventSchema> {
  const { context, ...data } = input;
  return TopStoriesCompletedEventSchema.parse(createCloudEvent({
    source: TOP_STORIES_EVENT_SOURCE,
    type: "top_stories_selection_completed",
    context,
    data,
    parseData: value => TopStoriesCompletedDataSchema.parse(value),
  }));
}

export function createTopStoriesFailedEvent(
  input: { context: OperationMetadata } & TopStoriesFailedData,
): z.infer<typeof TopStoriesFailedEventSchema> {
  const { context, ...data } = input;
  return TopStoriesFailedEventSchema.parse(createCloudEvent({
    source: TOP_STORIES_EVENT_SOURCE,
    type: "top_stories_selection_failed",
    context,
    data,
    parseData: value => TopStoriesFailedDataSchema.parse(value),
  }));
}

export function readTopStoriesDiagnosticEvent(raw: unknown): TopStoriesDiagnosticEvent {
  return TopStoriesDiagnosticEventSchema.parse(readCloudEvent(raw, value => value));
}
