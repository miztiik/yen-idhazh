/** In what order do admitted requests take the one turn the process runs at a time? */
export type SearchQueueRefusal = "BUSY" | "ABORTED";

export interface SearchTurn {
  readonly queuedMs: number;
  release(): void;
}

export interface SearchQueue {
  readonly waiting: number;
  acquire(signal: AbortSignal): Promise<SearchTurn | SearchQueueRefusal>;
  // Refuses everyone waiting and answers once the running turn, if any, is released.
  close(): Promise<void>;
}

interface Waiter {
  grant(): void;
  refuse(reason: SearchQueueRefusal): void;
}

// One turn runs at a time; up to `maxWaiting` more wait in arrival order and any further request is refused as busy.
export function createSearchQueue(maxWaiting: number): SearchQueue {
  const waiters: Waiter[] = [];
  let active = false;
  let closed = false;
  let settleIdle = () => {};
  const idle = new Promise<void>(resolve => { settleIdle = resolve; });

  function next() {
    const waiter = waiters.shift();
    if (waiter !== undefined) {
      active = true;
      waiter.grant();
    } else if (closed) {
      settleIdle();
    }
  }
  function takeTurn(queuedMs: number): SearchTurn {
    let released = false;
    return {
      queuedMs,
      release() {
        if (released) return;
        released = true;
        active = false;
        next();
      },
    };
  }

  return {
    get waiting() { return waiters.length; },
    acquire(signal) {
      if (closed) return Promise.resolve("BUSY");
      if (signal.aborted) return Promise.resolve("ABORTED");
      if (!active) {
        active = true;
        return Promise.resolve(takeTurn(0));
      }
      if (waiters.length >= maxWaiting) return Promise.resolve("BUSY");
      return new Promise(resolve => {
        const queuedAt = performance.now();
        const onAbort = () => {
          const index = waiters.indexOf(waiter);
          if (index !== -1) {
            waiters.splice(index, 1);
            resolve("ABORTED");
          }
        };
        const waiter: Waiter = {
          grant() {
            signal.removeEventListener("abort", onAbort);
            resolve(takeTurn(performance.now() - queuedAt));
          },
          refuse(reason) {
            signal.removeEventListener("abort", onAbort);
            resolve(reason);
          },
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiters.push(waiter);
      });
    },
    close() {
      closed = true;
      for (const waiter of waiters.splice(0)) waiter.refuse("BUSY");
      if (!active) settleIdle();
      return idle;
    },
  };
}
