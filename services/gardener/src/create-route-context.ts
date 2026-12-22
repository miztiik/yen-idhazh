/** Which operation does one request to the Gardener's child run in? */
import { createChildContext, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";

/** A child of the caller's trace when it sent one, else of the process's own. */
export function createRouteContext(headers: Headers, fallback: OperationMetadata): OperationMetadata {
  const parent = readTraceContext({
    traceparent: headers.get("traceparent") ?? undefined,
    tracestate: headers.get("tracestate") ?? undefined,
  });
  return createChildContext(parent ?? fallback);
}
