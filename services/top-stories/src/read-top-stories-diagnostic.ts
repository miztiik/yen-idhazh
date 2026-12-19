/** Validate native Top stories diagnostic envelopes for the shared supervisor mirror without leaking bodies. */
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { TopStoriesDiagnosticEventSchema } from "./create-top-stories-event";
import type { TopStoriesDiagnosticData, TopStoriesDiagnosticEvent } from "./create-top-stories-event";

export function readTopStoriesDiagnostic(
  raw: unknown,
  observe?: (event: TopStoriesDiagnosticEvent) => void,
): ApiDiagnostic<never, TopStoriesDiagnosticData> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { kind: "invalid" };
  if ("specversion" in raw && "type" in raw
    && (raw.type === "top_stories_selection_completed" || raw.type === "top_stories_selection_failed")) {
    const event = TopStoriesDiagnosticEventSchema.safeParse(raw);
    if (!event.success) return { kind: "invalid" };
    observe?.(event.data);
    return { kind: "native_event", createEvent: () => event.data };
  }
  return { kind: "invalid" };
}
