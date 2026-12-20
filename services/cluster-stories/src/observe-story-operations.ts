/** Observe owned cluster calls and Top stories diagnostics on one-use request traces. */
import { createRootContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { timeOwnedHttpResponse, warnUnobservedHttpTiming } from "@idhazh/serve-pipeline-apis/response";
import type { OwnedHttpTiming } from "@idhazh/serve-pipeline-apis/response";

type ClusterTask = "assemble-story-day" | "record-story-clusters";

export type StoryPerformance = {
  context: OperationMetadata;
  observe(task: ClusterTask | "select-top-stories", timing: OwnedHttpTiming): void;
};

export function observeStoryOperations(recording: StoryPerformance) {
  const assemblyTraces = new Map<string, { sent: string; selected: boolean; expected: boolean }>();
  const link = { traceId: recording.context.traceId, spanId: recording.context.spanId };
  return {
    async timeRequest<T>(
      task: ClusterTask,
      expectsSelection: boolean,
      signal: AbortSignal | undefined,
      execute: (headers: Record<string, string>, receive: (response: Response) => void) => Promise<T>,
    ): Promise<T> {
      // A CloudEvent carries its own span, not the parent. Reserve a fresh trace for this command.
      const timing = timeOwnedHttpResponse({
        operation: createRootContext({ links: [link] }), task, observe: receipt => recording.observe(task, receipt),
      });
      let outcome: OwnedHttpTiming["outcome"] = "error";
      if (task === "assemble-story-day" && expectsSelection) {
        assemblyTraces.set(timing.sent.traceId, { sent: timing.sent.spanId, selected: false, expected: false });
      }
      try {
        const result = await execute(timing.headers, timing.receive);
        outcome = "success";
        const entry = assemblyTraces.get(timing.sent.traceId);
        if (entry !== undefined) entry.expected = true;
        return result;
      } finally {
        timing.finish(signal?.aborted ? "cancelled" : outcome);
      }
    },
    recordSelection(timing: OwnedHttpTiming) {
      const { traceId, spanId } = timing.operation;
      const entry = assemblyTraces.get(traceId);
      if (entry === undefined || entry.sent === spanId || entry.selected) return;
      entry.selected = true;
      try {
        recording.observe("select-top-stories", timing);
      } catch {
        warnUnobservedHttpTiming("select-top-stories", "TIMING_RECEIPT_REJECTED");
      }
    },
    close() {
      for (const { expected, selected } of assemblyTraces.values()) {
        if (expected && !selected) warnUnobservedHttpTiming("select-top-stories", "UNUSABLE_RECEIVING_TRACE");
      }
    },
  };
}
