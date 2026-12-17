/** How does one local model session serialize immediate window calls and queued evaluations? */
import type { FaithfulnessModel } from "./load-faithfulness-model";

export interface QueueBounds {
  capacity: number;
  waitTimeoutMs: number;
}

export type SessionWaitFailure = "QUEUE_TIMEOUT" | "SERVICE_STOPPED" | "MODEL_SCORING_FAILED";

export interface FaithfulnessReservation {
  acquire(signal: AbortSignal): Promise<{ queueWaitMs: number } | { failed: SessionWaitFailure }>;
  scoreWindow(source: string, summary: string): Promise<number>;
  release(): void;
}

export interface FaithfulnessImmediateTurn {
  scoreWindow(source: string, summary: string): Promise<number>;
  release(): void;
}

export interface FaithfulnessSession {
  readonly status: "ready" | "stopping" | "failed";
  readonly failureCode: "MODEL_SCORING_FAILED" | null;
  readonly queueDepth: number;
  readonly queueCapacity: number;
  tryClaimImmediate(): FaithfulnessImmediateTurn | null;
  reserve(): FaithfulnessReservation | "QUEUE_FULL" | "SERVICE_STOPPED" | "MODEL_SCORING_FAILED";
  markFailed(): void;
  close(): Promise<void>;
}

interface Waiter {
  grant: () => void;
  fail: (reason: SessionWaitFailure) => void;
}

export function createFaithfulnessSession(
  model: FaithfulnessModel,
  bounds: QueueBounds = { capacity: 8, waitTimeoutMs: 60_000 },
): FaithfulnessSession {
  let busy = false;
  let closed = false;
  let failed = false;
  let activeInference: Promise<number> | undefined;
  let closing: Promise<void> | undefined;
  let reservedWaiting = 0;
  const waiters: Waiter[] = [];

  function dispatchNext() {
    if (busy || closed || failed) return;
    const next = waiters.shift();
    if (next !== undefined) {
      busy = true;
      next.grant();
    }
  }

  async function runModel(source: string, summary: string): Promise<number> {
    const pending = model.score(source, summary);
    activeInference = pending;
    try {
      return await pending;
    } finally {
      if (activeInference === pending) activeInference = undefined;
    }
  }

  return {
    get status() {
      return failed ? "failed" : closed ? "stopping" : "ready";
    },
    get failureCode() {
      return failed ? "MODEL_SCORING_FAILED" : null;
    },
    get queueDepth() {
      return reservedWaiting;
    },
    get queueCapacity() {
      return bounds.capacity;
    },
    tryClaimImmediate() {
      if (closed || failed || busy || reservedWaiting > 0) return null;
      busy = true;
      let released = false;
      return {
        scoreWindow(source, summary) {
          if (released) throw new Error("Scoring requires an active session turn");
          return runModel(source, summary);
        },
        release() {
          if (released) return;
          released = true;
          busy = false;
          dispatchNext();
        },
      };
    },
    reserve() {
      if (closed) return "SERVICE_STOPPED";
      if (failed) return "MODEL_SCORING_FAILED";
      if (reservedWaiting >= bounds.capacity) return "QUEUE_FULL";
      reservedWaiting += 1;
      const reservedAt = performance.now();
      let waitingCounted = true;
      let ownsActive = false;
      let released = false;
      let queuedWaiter: Waiter | undefined;

      function dropWaitingSlot() {
        if (waitingCounted) {
          waitingCounted = false;
          reservedWaiting -= 1;
        }
      }

      return {
        acquire(signal) {
          if (closed) {
            dropWaitingSlot();
            return Promise.resolve({ failed: "SERVICE_STOPPED" });
          }
          if (failed) {
            dropWaitingSlot();
            return Promise.resolve({ failed: "MODEL_SCORING_FAILED" });
          }
          if (!busy && waiters.length === 0) {
            dropWaitingSlot();
            busy = true;
            ownsActive = true;
            return Promise.resolve({ queueWaitMs: Math.max(0, performance.now() - reservedAt) });
          }
          const remainingMs = Math.max(0, bounds.waitTimeoutMs - (performance.now() - reservedAt));
          if (remainingMs === 0) {
            dropWaitingSlot();
            return Promise.resolve({ failed: "QUEUE_TIMEOUT" });
          }
          return new Promise(resolve => {
            let settled = false;
            const settle = (outcome: { queueWaitMs: number } | { failed: SessionWaitFailure }) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              signal.removeEventListener("abort", onAbort);
              if (queuedWaiter !== undefined) {
                const index = waiters.indexOf(queuedWaiter);
                if (index !== -1) waiters.splice(index, 1);
                queuedWaiter = undefined;
              }
              dropWaitingSlot();
              resolve(outcome);
            };
            const onAbort = () => settle({ failed: closed ? "SERVICE_STOPPED" : "QUEUE_TIMEOUT" });
            const timer = setTimeout(() => settle({ failed: "QUEUE_TIMEOUT" }), remainingMs);
            signal.addEventListener("abort", onAbort, { once: true });
            if (signal.aborted) {
              onAbort();
              return;
            }
            queuedWaiter = {
              grant() {
                ownsActive = true;
                settle({ queueWaitMs: Math.max(0, performance.now() - reservedAt) });
              },
              fail(reason) {
                settle({ failed: reason });
              },
            };
            waiters.push(queuedWaiter);
          });
        },
        scoreWindow(source, summary) {
          if (!ownsActive) throw new Error("Scoring requires an active session turn");
          return runModel(source, summary);
        },
        release() {
          if (released) return;
          released = true;
          if (queuedWaiter !== undefined) {
            const index = waiters.indexOf(queuedWaiter);
            if (index !== -1) waiters.splice(index, 1);
            queuedWaiter = undefined;
          }
          dropWaitingSlot();
          if (ownsActive) {
            ownsActive = false;
            busy = false;
            dispatchNext();
          }
        },
      };
    },
    markFailed() {
      failed = true;
      while (waiters.length > 0) waiters.shift()?.fail("MODEL_SCORING_FAILED");
    },
    close() {
      closed = true;
      while (waiters.length > 0) waiters.shift()?.fail("SERVICE_STOPPED");
      return closing ??= (async () => {
        if (activeInference !== undefined) await Promise.allSettled([activeInference]);
        await model.close();
      })();
    },
  };
}
