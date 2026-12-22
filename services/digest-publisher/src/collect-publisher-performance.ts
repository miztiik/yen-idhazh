/** Close Publisher phases once and combine trace-linked service calls separately. */
import type { TaskPerformanceRow } from "@idhazh/common-contracts";
import type { OwnedHttpTiming } from "@idhazh/serve-pipeline-apis/response";
import { startTaskTimer } from "@idhazh/task-performance/timer";

type PublisherPhase = "restore-digest-inputs" | "assemble" | "publish-digest-day"
  | "prepare-digest-corpus" | "review-digest-day";
type NativeTask = "assemble-story-day" | "record-story-clusters" | "select-top-stories" | "encode-search-texts";
type Timing = Pick<TaskPerformanceRow, "outcome" | "started_at" | "finished_at"> & { elapsed_ms: number };

export type PublisherPerformance = {
  measure<T>(task: PublisherPhase, execute: () => Promise<T>, classify?: (result: T) => Timing["outcome"]): Promise<T>;
  observe(task: NativeTask, timing: OwnedHttpTiming): void;
};

export function collectPublisherPerformance(signal: AbortSignal): PublisherPerformance & {
  measurements(): ReadonlyMap<PublisherPhase | NativeTask, Timing>;
} {
  const phases = new Map<PublisherPhase, Timing>();
  const totals = new Map<NativeTask, Timing>();
  const seenSpans = new Set<string>();
  let measuring = false;
  return {
    async measure(task, execute, classify) {
      if (signal.aborted || phases.has(task) || measuring) return execute();
      measuring = true;
      const stop = startTaskTimer();
      let outcome: Timing["outcome"] = "error";
      try {
        const result = await execute();
        outcome = classify?.(result) ?? "success";
        return result;
      } catch (error) {
        if (error instanceof DOMException && error.name === "TimeoutError") outcome = "cancelled";
        throw error;
      } finally {
        phases.set(task, { ...stop(), outcome: signal.aborted ? "cancelled" : outcome });
        measuring = false;
      }
    },
    observe(task, { operation, elapsed_ms, outcome }) {
      const span = `${operation.traceId}/${operation.spanId}`;
      if (seenSpans.has(span) || !Number.isFinite(elapsed_ms) || elapsed_ms < 0) return;
      seenSpans.add(span);
      const previous = totals.get(task);
      totals.set(task, {
        started_at: null,
        finished_at: null,
        elapsed_ms: (previous?.elapsed_ms ?? 0) + elapsed_ms,
        outcome: previous?.outcome === "error" || outcome === "error" ? "error"
          : previous?.outcome === "cancelled" || outcome === "cancelled" ? "cancelled" : "success",
      });
    },
    measurements: () => new Map<PublisherPhase | NativeTask, Timing>([...phases, ...totals]),
  };
}
