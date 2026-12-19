/** Which response context was actually observed as a child of this search request? */
import { readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";

export function readMatchedSearchContext(headers: Headers, request: OperationMetadata): OperationMetadata | undefined {
  const received = readTraceContext({
    traceparent: headers.get("traceparent") ?? undefined,
    tracestate: headers.get("tracestate") ?? undefined,
  });
  return received && received.traceId === request.traceId && received.spanId !== request.spanId
    ? received : undefined;
}
