/** Emit the established trace and count envelope without request content or leases. */
import { writeSync } from "node:fs";
import {
  CloudEventSchema, createChildContext, createCloudEvent, createRootContext, readTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import { ClusterErrorCode } from "./declare-cluster-contracts";

const source = "/services/cluster-stories";
export const CLUSTER_EVENT_VERSION = "2026-12-25";
const Duration = z.number().finite().nonnegative();
const Data = z.strictObject({
  phase: z.enum(["started", "ready", "stopped", "failed", "completed", "refused"]),
  code: z.union([ClusterErrorCode, z.enum(["STARTUP_FAILED", "SHUTDOWN_FAILED", "CLIENT_LEFT"])]).optional(),
  articles: z.int().nonnegative().optional(), skips: z.int().nonnegative().optional(),
  elapsed_ms: Duration.optional(), encode_elapsed_ms: Duration.optional(),
  cluster_elapsed_ms: Duration.optional(),
  vector_cache_hits: z.int().nonnegative().optional(),
});
export const ClusterEventSchema = z.strictObject({
  ...CloudEventSchema.shape,
  source: z.literal(source),
  type: z.enum(["cluster-stories.lifecycle", "cluster-stories.request"]),
  data: Data,
}).refine(value => CloudEventSchema.safeParse(value).success).meta({
  version: CLUSTER_EVENT_VERSION,
  readCompatibility: "current_only; the process that runs the cluster listener reads its events",
  changelog: [{ version: CLUSTER_EVENT_VERSION, change: "Use the shared CloudEvents envelope and W3C trace." }],
});
export type ClusterEvent = z.infer<typeof ClusterEventSchema>;

export function clusterRequestContext(request: Request) {
  const carrier = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return carrier === undefined ? createRootContext() : createChildContext(carrier);
}

export function emitClusterEvent(operation: OperationMetadata, data: z.input<typeof Data>, lifecycle = false) {
  const event = ClusterEventSchema.parse(createCloudEvent({
    source, type: lifecycle ? "cluster-stories.lifecycle" : "cluster-stories.request",
    context: operation, data, parseData: value => Data.parse(value),
  }));
  writeSync(process.stderr.fd, `${recordEventLine(event)}\n`);
}
