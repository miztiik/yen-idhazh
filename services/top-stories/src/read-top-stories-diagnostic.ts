/** Validate native Top stories diagnostic envelopes for the shared supervisor mirror without leaking bodies. */
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { TopStoriesDiagnosticEventSchema } from "./create-top-stories-event";
import type { TopStoriesDiagnosticData } from "./create-top-stories-event";

export function readTopStoriesDiagnostic(raw: unknown): ApiDiagnostic<never, TopStoriesDiagnosticData> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { kind: "invalid" };
  if ("specversion" in raw && "type" in raw
    && (raw.type === "top_stories_selection_completed" || raw.type === "top_stories_selection_failed")) {
    const event = TopStoriesDiagnosticEventSchema.safeParse(raw);
    return event.success ? { kind: "native_event", createEvent: () => event.data } : { kind: "invalid" };
  }
  return { kind: "invalid" };
}
