/** Relay bounded operator-command cleanup failures as host probe diagnostics. */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createProbeFailureEvent } from "./create-probe-event";
import type { ProbeEventOutput } from "./create-probe-event";

export { CommandBodyError } from "@idhazh/serve-pipeline-apis/operator-command";
export type ProbeRequestDiagnostics = { context: OperationMetadata; writeEvent: ProbeEventOutput };

export function readCommandBody(
  request: Request, maxBytes: number, diagnostics: ProbeRequestDiagnostics, timeoutMs?: number,
) {
  return readOperatorCommand(request, maxBytes, timeoutMs === undefined ? undefined : {
    ms: timeoutMs,
    onCleanupError: () => diagnostics.writeEvent(createProbeFailureEvent({
      context: diagnostics.context, type: "host_probe_body_cleanup_failed",
    })),
  });
}
