/** Match one verified failure from the owned child's diagnostic stream to its HTTP response. */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { DATA_DELIVERY_EVENT_SOURCE } from "./declare-event-source";
import { readDataDeliveryDiagnostic, VerifiedDeliveryFailureCodeSchema } from "./create-delivery-event";
import type { VerifiedDeliveryFailureCode } from "./create-delivery-event";

export function trackVerifiedDeliveryFailure(request: OperationMetadata) {
  let observed: { traceparent: string; code: VerifiedDeliveryFailureCode } | "ambiguous" | undefined;
  return {
    readDiagnostic(raw: unknown) {
      const diagnostic = readDataDeliveryDiagnostic(raw);
      if (diagnostic.kind === "native_event") {
        const event = diagnostic.createEvent(DATA_DELIVERY_EVENT_SOURCE);
        const data = event.data;
        if ("code" in data && "context" in data
          && data.context.traceId === request.traceId && data.context.parentSpanId === request.spanId) {
          const code = VerifiedDeliveryFailureCodeSchema.parse(data.code);
          observed = observed === undefined ? { traceparent: event.traceparent, code } : "ambiguous";
        }
      } else if (diagnostic.kind === "invalid" && raw !== null && typeof raw === "object"
        && "source" in raw && raw.source === DATA_DELIVERY_EVENT_SOURCE
        && "type" in raw && raw.type === "data_delivery_failed") {
        observed = "ambiguous";
      }
      return diagnostic;
    },
    codeForResponse(traceparent: string | null): VerifiedDeliveryFailureCode | undefined {
      return observed !== undefined && observed !== "ambiguous" && observed.traceparent === traceparent
        ? observed.code : undefined;
    },
  };
}
