/** Which pool cases should one run send through the real planner and worker? */
import { createHash } from "node:crypto";

/** A stable shuffle: the same run id orders the pool the same way, another run id orders it differently. */
function rotation(runId: string, canaryId: string): string {
  return createHash("sha256").update(`${runId}|${canaryId}`, "utf8").digest("hex");
}

/**
 * Cases without a result today come first, up to the catch-up limit; once every case has one, the normal limit
 * repeats cases. Within either group, cases not tried within the lookback come first, then the least recently tried,
 * and the run id breaks ties, so a retry repeats its picks while the next run starts somewhere else.
 */
export function pickCanaries(input: {
  pool: readonly string[];
  lastTriedAt: ReadonlyMap<string, string>;
  covered: ReadonlySet<string>;
  limit: number;
  catchUpLimit: number;
  runId: string;
}): { picks: string[]; tried: number; untried: number; limitUsed: number } {
  const pending = input.pool.filter(id => !input.covered.has(id));
  const limitUsed = pending.length > 0 ? input.catchUpLimit : input.limit;
  const ordered = [...(pending.length > 0 ? pending : input.pool)].sort((first, second) => {
    const firstTried = input.lastTriedAt.get(first);
    const secondTried = input.lastTriedAt.get(second);
    if (firstTried === undefined && secondTried !== undefined) return -1;
    if (firstTried !== undefined && secondTried === undefined) return 1;
    if (firstTried !== undefined && secondTried !== undefined && firstTried !== secondTried) {
      return firstTried < secondTried ? -1 : 1;
    }
    return rotation(input.runId, first) < rotation(input.runId, second) ? -1 : 1;
  });
  const tried = input.pool.filter(id => input.lastTriedAt.has(id)).length;
  return { picks: ordered.slice(0, limitUsed), tried, untried: input.pool.length - tried, limitUsed };
}
