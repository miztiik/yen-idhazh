/** How many milliseconds of its time budget does a shard have left, counted from when it started? */
import type { ShardClock } from "./declare-shard-run";

// Minutes to milliseconds: a unit, not a knob.
const MILLISECONDS_PER_MINUTE = 60_000;

/**
 * Starts counting at the shard's own forward-moving clock, now, and answers how much of `minutes` is left each time it
 * is asked: whole milliseconds, never below zero, and zero for good once spent. A run with no budget, which is how a
 * person's own command runs a task, answers null and never reads the clock.
 */
export function createShardTimeLeft(clock: ShardClock, minutes: number | null): () => number | null {
  if (minutes === null) return () => null;
  const startedAt = clock.elapsed();
  const budget = minutes * MILLISECONDS_PER_MINUTE;
  return () => Math.max(0, Math.floor(budget - (clock.elapsed() - startedAt)));
}
