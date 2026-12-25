/** Which child lines may the Gardener owner forward as events, and which does it refuse as invalid? */
import { readTraceContext } from "@idhazh/common-contracts";
import type { GardenerEventData, OperationMetadata } from "@idhazh/common-contracts";
import type { HostedMachineEvent } from "@idhazh/host-probes/hosted-events";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { readGardenerEvent } from "./read-gardener-event";
import { GardenerDiagnosticSchema } from "./declare-gardener-diagnostics";

type HostedReader = (raw: unknown) => HostedMachineEvent | undefined;

/**
 * The decoder for one owner. The reader of machine listener lines needs the machine packages, so it loads here; on a
 * runner without them no child runs a listener, and no line of one is admitted.
 */
export async function loadGardenerDiagnosticDecoder(
  load: () => Promise<{ readHostedMachineEvent: HostedReader }> = () => import("@idhazh/host-probes/hosted-events"),
) {
  const readHosted = await load().then(module => module.readHostedMachineEvent, (): HostedReader => () => undefined);
  return (
    raw: unknown, context: OperationMetadata,
  ): ApiDiagnostic<never, GardenerEventData | HostedMachineEvent["data"]> => {
    const diagnostic = GardenerDiagnosticSchema.safeParse(raw);
    if (diagnostic.success) {
      const { code } = diagnostic.data;
      return {
        kind: "event",
        data: { phase: "module_failed", code, severity: code === "GARDENER_BODY_CLEANUP_FAILED" ? "error" : "warning" },
      };
    }
    const read = readGardenerEvent(raw);
    if (read.kind === "invalid") {
      // The child measures through its own machine listener, which keeps a trace of its own for its lifetime, so
      // these are admitted by their closed schemas alone.
      const hosted = readHosted(raw);
      return hosted === undefined ? { kind: "invalid" } : { kind: "native_event", createEvent: () => hosted };
    }
    const { event } = read;
    const trace = readTraceContext({
      traceparent: event.traceparent, tracestate: event.tracestate,
    });
    // A Gardener event on another trace was not written by the child this owner started.
    return trace?.traceId === context.traceId ? { kind: "native_event", createEvent: () => event } : { kind: "invalid" };
  };
}
