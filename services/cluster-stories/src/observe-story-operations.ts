/** Observe owned cluster calls and Top stories diagnostics on one-use request traces. */
import { createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";

type StoryTiming = {
  operation: OperationMetadata;
  elapsed_ms: number;
  outcome: "success" | "error" | "cancelled";
};

type ClusterTask = "assemble-story-day" | "record-story-clusters";

export type StoryPerformance = {
  context: OperationMetadata;
  observe(task: ClusterTask | "select-top-stories", timing: StoryTiming): void;
};

export function observeStoryOperations(recording: StoryPerformance) {
  const assemblyTraces = new Map<string, string>();
  const link = { traceId: recording.context.traceId, spanId: recording.context.spanId };
  return {
    async timeRequest<T>(
      task: ClusterTask,
      signal: AbortSignal | undefined,
      execute: (headers: Record<string, string>, receive: (response: Response) => void) => Promise<T>,
    ): Promise<T> {
      // A CloudEvent carries its own span, not the parent. Reserve a fresh trace for this command.
      const sent = createRootContext({ links: [link] });
      let received: OperationMetadata | undefined;
      let outcome: StoryTiming["outcome"] = "error";
      if (task === "assemble-story-day") assemblyTraces.set(sent.traceId, sent.spanId);
      const started = performance.now();
      try {
        const result = await execute(writeTraceContext(sent), response => {
          const trace = readTraceContext({ traceparent: response.headers.get("traceparent") ?? undefined });
          if (trace?.traceId === sent.traceId && trace.spanId !== sent.spanId) received = trace;
        });
        outcome = "success";
        return result;
      } finally {
        if (received !== undefined) {
          if (signal?.aborted) outcome = "cancelled";
          try {
            recording.observe(task, { operation: received, elapsed_ms: performance.now() - started, outcome });
          } catch {
            console.error(JSON.stringify({ event: "cluster_story_measurement_unavailable", task }));
          }
        }
      }
    },
    recordSelection(timing: StoryTiming) {
      const { traceId, spanId } = timing.operation;
      const sent = assemblyTraces.get(traceId);
      if (sent === undefined || sent === spanId) return;
      assemblyTraces.delete(traceId);
      recording.observe("select-top-stories", timing);
    },
  };
}
