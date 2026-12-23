/** Validate live telemetry diagnostic envelopes for the shared supervisor mirror. */
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { LiveDiagnosticEventSchema } from "./create-live-event";
import type { LiveDiagnosticEvent } from "./create-live-event";

export function readLiveDiagnostic(raw: unknown): ApiDiagnostic<never, LiveDiagnosticEvent["data"]> {
  const event = LiveDiagnosticEventSchema.safeParse(raw);
  return event.success ? { kind: "native_event", createEvent: () => event.data } : { kind: "invalid" };
}
