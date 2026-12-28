/** Which safe CloudEvents report a track-topics method's stages, outcome and failure? */
import { CloudEventSchema, CountSchema, createCloudEvent, NonNegativeSchema } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { z } from "zod";

export const TRACK_TOPICS_EVENT_SOURCE = "/services/track-topics" as const;
export const TRACK_TOPICS_EVENT_VERSION = "2026-12-27" as const;

const meta = {
  version: TRACK_TOPICS_EVENT_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [
    { version: TRACK_TOPICS_EVENT_VERSION, change: "Add the explain-event operation." },
    { version: TRACK_TOPICS_EVENT_VERSION, change: "Add the rank-hot-topics operation." },
    { version: TRACK_TOPICS_EVENT_VERSION, change: "Add the revise-event-tree and revise-topic-tree operations." },
    { version: TRACK_TOPICS_EVENT_VERSION, change: "Add the place-new-stories operation." },
    { version: TRACK_TOPICS_EVENT_VERSION, change: "Add the link-story-events and assign-event-topics operations." },
    { version: TRACK_TOPICS_EVENT_VERSION, change: "Rename the label-topic operation to suggest-topic-names." },
    { version: "2026-12-26", change: "Add the link-story-sets operation." },
    { version: "2026-12-25", change: "Remove the assign-story-topics operation and add write-briefing." },
    { version: "2026-12-24", change: "Add the score-topic-map operation." },
    { version: "2026-12-23", change: "Declare stage, completion and failure events without story text." },
  ],
};

export const TrackTopicsEventDataSchema = z.strictObject({
  operation: z.enum([
    "build-topic-map", "suggest-topic-names", "digest-event", "score-topic-map", "write-briefing", "link-story-sets",
    "link-story-events", "assign-event-topics", "place-new-stories", "revise-event-tree", "revise-topic-tree",
    "explain-event", "rank-hot-topics",
  ]),
  stage: z.string().max(32).nullable(),
  duration_ms: NonNegativeSchema,
  items: CountSchema,
  code: z.string().max(64).nullable(),
}).meta(meta);
export type TrackTopicsEventData = z.infer<typeof TrackTopicsEventDataSchema>;

export const TrackTopicsEventSchema = CloudEventSchema.safeExtend({
  source: z.literal(TRACK_TOPICS_EVENT_SOURCE),
  type: z.enum(["track_topics_stage_completed", "track_topics_operation_completed", "track_topics_operation_failed"]),
  data: TrackTopicsEventDataSchema,
}).meta(meta);
export type TrackTopicsEvent = z.infer<typeof TrackTopicsEventSchema>;

export function createTrackTopicsEvent(
  type: TrackTopicsEvent["type"], context: OperationMetadata, data: TrackTopicsEventData,
): TrackTopicsEvent {
  return TrackTopicsEventSchema.parse(createCloudEvent({
    source: TRACK_TOPICS_EVENT_SOURCE,
    type,
    context,
    data,
    parseData: value => TrackTopicsEventDataSchema.parse(value),
  }));
}
