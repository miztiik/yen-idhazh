/** Which events does a process that hosts the machine listener write to its own owner? */
import { FingerprintEventSchema } from "@idhazh/host-fingerprints/diagnostic";
import type { FingerprintEvent } from "@idhazh/host-fingerprints/diagnostic";
import { ServerLifecycleEventSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ServerLifecycleEvent } from "@idhazh/serve-pipeline-apis/evidence";
import { ProbeEventSchema } from "./create-probe-event";
import type { ProbeEvent } from "./create-probe-event";

export type HostedMachineEvent = FingerprintEvent | ProbeEvent | ServerLifecycleEvent;

/**
 * The listener's own events, which the host passes on unchanged, and the lifecycle events the host writes about that
 * listener. A profile line never gets here, because the host keeps it, and free text is not an event.
 */
export function readHostedMachineEvent(raw: unknown): HostedMachineEvent | undefined {
  const lifecycle = ServerLifecycleEventSchema.safeParse(raw);
  if (lifecycle.success) return lifecycle.data.data.group === "machine" ? lifecycle.data : undefined;
  return FingerprintEventSchema.safeParse(raw).data ?? ProbeEventSchema.safeParse(raw).data;
}
