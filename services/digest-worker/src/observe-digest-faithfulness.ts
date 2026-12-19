/** Measure a scoring call only when its owned response carries a matched trace. */
import { createChildContext, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { measureDigestOperations } from "./measure-digest-operations";
import { createDigestTrace } from "./record-digest-trace";

export async function observeDigestFaithfulness<T>(input: {
  operation: OperationMetadata;
  observations: ReturnType<typeof measureDigestOperations>;
  trace?: ReturnType<typeof createDigestTrace>;
  itemId?: string;
  signal: AbortSignal;
  execute: (
    operation: OperationMetadata, received: (response: Response) => void, onHttpDuration: (elapsedMs: number) => void,
  ) => Promise<T>;
}): Promise<T> {
  input.signal.throwIfAborted();
  const execute = async (operation: OperationMetadata) => {
    let receivingSpanId: string | undefined;
    let elapsedMs: number | undefined;
    let outcome: "success" | "error" | "cancelled" = "error";
    try {
      const result = await input.execute(operation, response => {
        const received = readTraceContext({
          traceparent: response.headers.get("traceparent") ?? undefined,
          tracestate: response.headers.get("tracestate") ?? undefined,
        });
        if (received !== undefined && received.traceId === operation.traceId && received.spanId !== operation.spanId) {
          receivingSpanId = received.spanId;
        }
      }, duration => { elapsedMs = duration; });
      outcome = input.signal.aborted ? "cancelled" : "success";
      return result;
    } finally {
      if (receivingSpanId === undefined || elapsedMs === undefined) {
        input.observations.markUnavailable("score-faithfulness-window");
      } else {
        try {
          input.observations.add("score-faithfulness-window", {
            operation, outcome: input.signal.aborted ? "cancelled" : outcome,
          }, elapsedMs, receivingSpanId);
        } catch {
          input.observations.markUnavailable("score-faithfulness-window");
        }
      }
    }
  };
  if (input.trace === undefined) return execute(createChildContext(input.operation));
  const result = await input.trace.run(async operation => ({
    value: await execute(operation), outcome: "ok",
  }), input.signal, "score", input.itemId);
  return result.value;
}
