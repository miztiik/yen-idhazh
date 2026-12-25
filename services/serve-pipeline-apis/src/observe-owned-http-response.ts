/** Time one bounded reply without treating its trace as authority for the request or payload. */
import { readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";

export type OwnedHttpTiming = {
  operation: OperationMetadata;
  elapsed_ms: number;
  outcome: "success" | "error" | "cancelled";
};

type TimingFailure = "NO_BOUNDED_RESPONSE" | "UNUSABLE_RECEIVING_TRACE" | "TIMING_RECEIPT_REJECTED";

export function warnUnobservedHttpTiming(task: string, code: TimingFailure): void {
  writeEventLine({ event: "native_operation_timing_unavailable", task, code });
}

export function readMatchedResponseContext(headers: Headers, sent: OperationMetadata): OperationMetadata | undefined {
  const received = readTraceContext({
    traceparent: headers.get("traceparent") ?? undefined,
    tracestate: headers.get("tracestate") ?? undefined,
  });
  return received?.traceId === sent.traceId && received.spanId !== sent.spanId ? received : undefined;
}

export function timeOwnedHttpResponse(input: {
  operation: OperationMetadata;
  task: string;
  observe: (timing: OwnedHttpTiming) => void;
}) {
  const sent = input.operation;
  const headers = writeTraceContext(sent);
  const started = performance.now();
  let evidence: Omit<OwnedHttpTiming, "outcome"> | undefined;
  let missing: TimingFailure = "NO_BOUNDED_RESPONSE";
  return {
    sent,
    headers,
    receive(response: Response, bodyEnd = performance.now()) {
      const operation = readMatchedResponseContext(response.headers, sent);
      if (operation !== undefined) {
        evidence = { operation, elapsed_ms: bodyEnd - started };
      } else {
        missing = "UNUSABLE_RECEIVING_TRACE";
      }
    },
    finish(outcome: OwnedHttpTiming["outcome"], observedInterruption = false) {
      if (evidence === undefined && outcome === "cancelled" && observedInterruption) {
        evidence = { operation: sent, elapsed_ms: performance.now() - started };
      }
      if (evidence === undefined) {
        warnUnobservedHttpTiming(input.task, missing);
        return;
      }
      try {
        input.observe({ ...evidence, outcome });
      } catch {
        warnUnobservedHttpTiming(input.task, "TIMING_RECEIPT_REJECTED");
      }
    },
  };
}
