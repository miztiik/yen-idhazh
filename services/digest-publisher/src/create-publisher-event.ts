/** How does the publisher report a completed or refused command without exposing inputs? */
import {
  CloudEventSchema, createCloudEvent, OperationMetadataSchema, readCloudEvent, writeTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { z } from "zod";
import { DIGEST_PUBLISH_VERSION, PublishDigestRefusalSchema, PublishDigestResultSchema } from "./declare-publisher-contracts";

const source = "/services/digest-publisher";
const elapsed = z.number().finite().nonnegative();
const completed = z.strictObject({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  status: PublishDigestResultSchema.shape.status,
  items_planned: z.int().nonnegative(),
  items_published: z.int().nonnegative(),
  items_failed: z.int().nonnegative(),
  duration_ms: elapsed,
  context: OperationMetadataSchema,
});
const failed = z.strictObject({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  code: PublishDigestRefusalSchema.shape.code,
  duration_ms: elapsed,
  context: OperationMetadataSchema,
});
function traceMatches(value: {
  data: { context: OperationMetadata };
  traceparent: string;
  tracestate?: string | undefined;
}) {
  const trace = writeTraceContext(value.data.context);
  return value.traceparent === trace.traceparent && value.tracestate === trace.tracestate;
}

const completedEvent = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(source),
  type: z.literal("digest_publish_completed"),
  data: completed,
}).refine(value => CloudEventSchema.safeParse(value).success)
  .refine(traceMatches);
const failedEvent = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(source),
  type: z.literal("digest_publish_failed"),
  data: failed,
}).refine(value => CloudEventSchema.safeParse(value).success)
  .refine(traceMatches);
export const PublisherEventSchema = z.union([completedEvent, failedEvent]);

export function createPublisherCompletedEvent(input: {
  context: OperationMetadata;
  result: z.infer<typeof PublishDigestResultSchema>;
  duration_ms: number;
}) {
  const result = PublishDigestResultSchema.parse(input.result);
  return completedEvent.parse(createCloudEvent({
    source, type: "digest_publish_completed", context: input.context,
    data: {
      version: DIGEST_PUBLISH_VERSION, status: result.status,
      items_planned: result.items_planned, items_published: result.items_published,
      items_failed: result.items_failed, duration_ms: input.duration_ms, context: input.context,
    },
    parseData: value => completed.parse(value),
  }));
}

export function createPublisherFailedEvent(input: {
  context: OperationMetadata;
  code: z.infer<typeof PublishDigestRefusalSchema>["code"];
  duration_ms: number;
}) {
  return failedEvent.parse(createCloudEvent({
    source, type: "digest_publish_failed", context: input.context,
    data: { version: DIGEST_PUBLISH_VERSION, code: input.code, duration_ms: input.duration_ms, context: input.context },
    parseData: value => failed.parse(value),
  }));
}

export function readPublisherEvent(raw: unknown) {
  return PublisherEventSchema.parse(readCloudEvent(raw, value => value));
}
