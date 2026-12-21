/** Sum only trace-linked observations of repeated digest service work. */
import { OperationMetadataSchema } from "@idhazh/common-contracts/schemas/operation-metadata";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { startTaskTimer } from "../../task-performance/src/start-task-timer";

type Outcome = "success" | "error" | "cancelled";
type Observation = { operation: OperationMetadata; outcome: Outcome };

export function measureDigestOperations(parent: OperationMetadata) {
  const context = OperationMetadataSchema.parse(parent);
  const spans = new Set<string>();
  const receivingSpans = new Set<string>();
  const totals = new Map<string, { elapsed: number; outcome: Outcome }>();
  const unavailable = new Set<string>();
  let pending = 0;
  let closed = false;
  let incomplete = false;

  function add(task: string, observation: Observation, elapsed: number, receivingSpanId?: string) {
    if (closed) throw new Error("Digest operation totals are already closed");
    if (!task.trim() || !Number.isFinite(elapsed) || elapsed < 0) {
      throw new Error("Digest operation requires a named, measured duration");
    }
    const operation = OperationMetadataSchema.parse(observation.operation);
    if (operation.traceId !== context.traceId || operation.parentSpanId !== context.spanId
      || spans.has(operation.spanId) || receivingSpans.has(operation.spanId)
      || (receivingSpanId !== undefined && (receivingSpanId === operation.spanId
        || receivingSpans.has(receivingSpanId) || spans.has(receivingSpanId)))) {
      throw new Error("Digest operation is not a unique child of the work trace");
    }
    if (!["success", "error", "cancelled"].includes(observation.outcome)) {
      throw new Error("Digest operation outcome is invalid");
    }
    spans.add(operation.spanId);
    if (receivingSpanId !== undefined) receivingSpans.add(receivingSpanId);
    const previous = totals.get(task);
    const outcome = observation.outcome === "cancelled" || previous?.outcome === "cancelled"
      ? "cancelled"
      : observation.outcome === "error" || previous?.outcome === "error" ? "error" : "success";
    totals.set(task, { elapsed: (previous?.elapsed ?? 0) + elapsed, outcome });
  }

  function rows() {
    return [...totals].filter(([task]) => !unavailable.has(task)).map(([task_name, total]) => ({
      task_name,
      measurement: {
        task_kind: "workflow-task" as const,
        outcome: total.outcome,
        elapsed_ms: total.elapsed,
        started_at: null,
        finished_at: null,
      },
    }));
  }
  return {
    add,
    markUnavailable(task: string) {
      if (closed || !task.trim()) throw new Error("Digest operation cannot be marked unavailable");
      unavailable.add(task);
    },
    async observe<T>(
      task: string,
      signal: AbortSignal,
      execute: () => Promise<{ value: T; observation: Observation }>,
    ): Promise<T> {
      if (closed) throw new Error("Digest operation totals are already closed");
      if (!task.trim()) throw new Error("Digest operation task name is required");
      signal.throwIfAborted();
      pending += 1;
      const finish = startTaskTimer();
      try {
        const { value, observation } = await execute();
        const timing = finish();
        add(task, observation, timing.elapsed_ms);
        return value;
      } catch (error) {
        incomplete = true;
        throw error;
      } finally {
        pending -= 1;
      }
    },
    close() {
      if (closed || pending !== 0 || incomplete || unavailable.size > 0) throw new Error("Digest operation totals cannot close with incomplete evidence");
      closed = true;
      return rows();
    },
    closeAvailable() {
      if (closed || pending !== 0 || incomplete) throw new Error("Digest operation totals cannot close with incomplete evidence");
      closed = true;
      return { totals: rows(), unavailable: [...unavailable] };
    },
  };
}
