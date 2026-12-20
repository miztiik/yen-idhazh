/** Measure one search call only when the owned client matched its response context. */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { measureDigestOperations } from "./measure-digest-operations";

export async function observeDigestSearch<T>(input: {
  operation: OperationMetadata;
  signal: AbortSignal;
  observations?: ReturnType<typeof measureDigestOperations>;
  execute: (received: (context: OperationMetadata, durationMs: number) => void) => Promise<T>;
}): Promise<T> {
  input.signal.throwIfAborted();
  let received: { context: OperationMetadata; durationMs: number } | undefined;
  let duplicates = false;
  let outcome: "success" | "error" | "cancelled" = "error";
  try {
    const result = await input.execute((context, durationMs) => {
      if (received !== undefined) duplicates = true;
      received = { context, durationMs };
    });
    outcome = input.signal.aborted ? "cancelled" : "success";
    return result;
  } finally {
    if (input.observations !== undefined) {
      if (received === undefined || duplicates || received.context.traceId !== input.operation.traceId
        || received.context.spanId === input.operation.spanId
        || !Number.isFinite(received.durationMs) || received.durationMs < 0) {
        input.observations.markUnavailable("encode-search-texts");
      } else {
        try {
          input.observations.add("encode-search-texts", {
            operation: input.operation, outcome: input.signal.aborted ? "cancelled" : outcome,
          }, received.durationMs, received.context.spanId);
        } catch {
          input.observations.markUnavailable("encode-search-texts");
        }
      }
    }
  }
}
