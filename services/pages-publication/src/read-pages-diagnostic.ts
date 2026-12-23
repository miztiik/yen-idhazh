/** Validate publication diagnostic envelopes for the shared supervisor mirror. */
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { PagesDiagnosticEventSchema } from "./create-pages-event";
import type { PagesDiagnosticEvent } from "./create-pages-event";

export function readPagesDiagnostic(raw: unknown): ApiDiagnostic<never, PagesDiagnosticEvent["data"]> {
  const event = PagesDiagnosticEventSchema.safeParse(raw);
  return event.success ? { kind: "native_event", createEvent: () => event.data } : { kind: "invalid" };
}
