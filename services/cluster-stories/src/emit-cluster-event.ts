/** Emit the established trace and count envelope without request content or leases. */
import { randomUUID } from "node:crypto";
import { writeSync } from "node:fs";
import { OperationMetadataSchema, createChildContext, createRootContext, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { z } from "zod";
import { ClusterErrorCode } from "./declare-cluster-contracts";

const Duration = z.number().finite().nonnegative();
const Data = z.strictObject({
  phase: z.enum(["started", "ready", "stopped", "failed", "completed", "refused"]),
  code: z.union([ClusterErrorCode, z.enum(["STARTUP_FAILED", "SHUTDOWN_FAILED", "CLIENT_LEFT"])]).optional(),
  articles: z.int().nonnegative().optional(), skips: z.int().nonnegative().optional(),
  elapsed_ms: Duration.optional(), encode_elapsed_ms: Duration.optional(),
  cluster_elapsed_ms: Duration.optional(), verify_elapsed_ms: Duration.optional(),
  vector_cache_hits: z.int().nonnegative().optional(),
});
const Event = z.strictObject({
  specversion: z.literal("1.0"), id: z.uuid(), source: z.literal("/services/cluster-stories"),
  type: z.enum(["cluster-stories.lifecycle", "cluster-stories.request"]), time: z.iso.datetime(),
  datacontenttype: z.literal("application/json"), operation: OperationMetadataSchema, data: Data,
});

export function clusterRequestContext(request: Request) {
  const carrier = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return carrier === undefined ? createRootContext() : createChildContext(carrier);
}

export function emitClusterEvent(operation: OperationMetadata, data: z.input<typeof Data>, lifecycle = false) {
  const event = Event.parse({
    specversion: "1.0", id: randomUUID(), source: "/services/cluster-stories",
    type: lifecycle ? "cluster-stories.lifecycle" : "cluster-stories.request",
    time: new Date().toISOString(), datacontenttype: "application/json", operation, data,
  });
  writeSync(process.stderr.fd, `${JSON.stringify(event)}\n`);
}
