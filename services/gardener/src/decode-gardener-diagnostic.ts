/** Which child lines may the Gardener owner forward as events, and which does it refuse as invalid? */
import { readTraceContext } from "@idhazh/common-contracts";
import type { GardenerEventData, OperationMetadata } from "@idhazh/common-contracts";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { readGardenerEvent } from "./read-gardener-event";
import { GardenerDiagnosticSchema } from "./declare-gardener-diagnostics";

export function decodeGardenerDiagnostic(raw: unknown, context: OperationMetadata): ApiDiagnostic<never, GardenerEventData> {
  const diagnostic = GardenerDiagnosticSchema.safeParse(raw);
  if (diagnostic.success) {
    const { code } = diagnostic.data;
    return {
      kind: "event",
      data: { phase: "module_failed", code, severity: code === "GARDENER_BODY_CLEANUP_FAILED" ? "error" : "warning" },
    };
  }
  const read = readGardenerEvent(raw);
  if (read.kind === "invalid") return { kind: "invalid" };
  const { event } = read;
  const trace = readTraceContext({
    traceparent: event.traceparent, tracestate: event.tracestate,
  });
  // An event on another trace was not written by the child this owner started.
  return trace?.traceId === context.traceId ? { kind: "native_event", createEvent: () => event } : { kind: "invalid" };
}
