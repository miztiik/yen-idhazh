/** How does a long loop over large chunks keep garbage from piling up between chunks? */

// Rows between forced collections. A row leaves tens of kilobytes of garbage (its validated copy and its digest text).
export const ROWS_PER_COLLECTION = 2048;

export type GarbagePacer = {
  /** Counts rows just processed and collects once a collection's worth has gone by. */
  rowsDone(count: number): void;
  /** Collects now, at the end of a chunk or row group. */
  chunkDone(): void;
};

/**
 * JavaScriptCore decides when to collect from how much the JS heap has grown, and does not weigh the typed arrays
 * and decoded rows a chunk holds, so a loop that makes megabytes of garbage per chunk climbs far above what is live.
 * Measured on 151-column rows: process memory grew by 500 MB over 12 row groups without a collection between
 * them and stayed flat with one.
 */
export function collectGarbage(): void {
  Bun.gc(true);
}

export function createGarbagePacer(): GarbagePacer {
  let pending = 0;
  return {
    rowsDone(count) {
      pending += count;
      if (pending >= ROWS_PER_COLLECTION) {
        collectGarbage();
        pending = 0;
      }
    },
    chunkDone() {
      collectGarbage();
      pending = 0;
    },
  };
}
