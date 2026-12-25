/** How does the publisher report an outcome or site warning without exposing inputs? */
import {
  CloudEventSchema, createCloudEvent, OperationMetadataSchema, readCloudEvent, writeTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { z } from "zod";
import { DIGEST_PUBLISH_VERSION, PublishDigestRefusalSchema, PublishDigestResultSchema } from "./declare-publisher-contracts";
import { PublisherSiteBudgetDiagnosticSchema, PublisherWarningDiagnosticSchema } from "./declare-publisher-diagnostics";

const source = "/services/digest-publisher";
const nonnegativeNumber = z.number().finite().nonnegative();
const completed = z.strictObject({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  status: PublishDigestResultSchema.shape.status,
  items_planned: z.int().nonnegative(),
  items_published: z.int().nonnegative(),
  items_failed: z.int().nonnegative(),
  duration_ms: nonnegativeNumber,
  context: OperationMetadataSchema,
});
const failed = z.strictObject({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  code: PublishDigestRefusalSchema.shape.code,
  duration_ms: nonnegativeNumber,
  context: OperationMetadataSchema,
});
const siteBudgetWarning = PublisherSiteBudgetDiagnosticSchema.extend({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  severity: z.literal("warning"),
  context: OperationMetadataSchema,
});
const sourceHealth = z.strictObject({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  status: z.enum(["written", "unavailable"]),
  sources: z.int().nonnegative(),
  complete_dates: z.int().nonnegative(),
  warnings: z.int().nonnegative(),
  cause: z.array(z.string().max(80)).max(4),
  duration_ms: nonnegativeNumber,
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
export const PublisherSiteBudgetEventSchema = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(source),
  type: z.literal("digest_publish_site_budget_warning"),
  data: siteBudgetWarning,
}).refine(value => CloudEventSchema.safeParse(value).success)
  .refine(traceMatches);
export const PublisherSourceHealthEventSchema = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(source),
  type: z.literal("digest_publish_source_health"),
  data: sourceHealth,
}).refine(value => CloudEventSchema.safeParse(value).success)
  .refine(traceMatches);
const warningData = z.strictObject({
  version: z.literal(DIGEST_PUBLISH_VERSION),
  severity: z.literal("warning"),
  context: OperationMetadataSchema,
  diagnostic: PublisherWarningDiagnosticSchema,
});
const warningEvent = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(source),
  type: z.literal("digest_publish_warning"),
  data: warningData,
}).refine(value => CloudEventSchema.safeParse(value).success)
  .refine(traceMatches);
export const PublisherEventSchema = z.union([completedEvent, failedEvent]);

export function createPublisherSourceHealthEvent(input: {
  context: OperationMetadata;
  data: Omit<z.input<typeof sourceHealth>, "version" | "context">;
}) {
  return PublisherSourceHealthEventSchema.parse(createCloudEvent({
    source, type: "digest_publish_source_health", context: input.context,
    data: { ...input.data, version: DIGEST_PUBLISH_VERSION, context: input.context },
    parseData: value => sourceHealth.parse(value),
  }));
}

export function createPublisherWarningEvent(input: {
  context: OperationMetadata;
  diagnostic: z.infer<typeof PublisherWarningDiagnosticSchema>;
}) {
  return warningEvent.parse(createCloudEvent({
    source, type: "digest_publish_warning", context: input.context,
    data: { version: DIGEST_PUBLISH_VERSION, severity: "warning", context: input.context, diagnostic: input.diagnostic },
    parseData: value => warningData.parse(value),
  }));
}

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

export function createPublisherSiteBudgetEvent(input: {
  context: OperationMetadata;
  diagnostic: z.infer<typeof PublisherSiteBudgetDiagnosticSchema>;
}) {
  const diagnostic = PublisherSiteBudgetDiagnosticSchema.parse(input.diagnostic);
  return PublisherSiteBudgetEventSchema.parse(createCloudEvent({
    source, type: "digest_publish_site_budget_warning", context: input.context,
    data: {
      ...diagnostic, version: DIGEST_PUBLISH_VERSION, severity: "warning", context: input.context,
    },
    parseData: value => siteBudgetWarning.parse(value),
  }));
}

export function readPublisherEvent(raw: unknown) {
  return PublisherEventSchema.parse(readCloudEvent(raw, value => value));
}
