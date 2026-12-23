/** What does a shard exit with, and what does that code mean to a person? */
import type { RunGardenerShardResult } from "./declare-run-gardener-shard";

// The four codes, worst first: 2 is a check that refused the shard and is never retried; 3 is a push main refused,
// every try, retried at the next wake; 1 is a task or the shard itself that failed, retried at the next wake; 0 is
// everything landed, or nothing did because main moved on and the next wake does the work again. A shard exits with
// the worst code any part of it earned. A shard the owner never heard back from exits with 1 or 2 by the failure's
// own kind (`reportGardenerFailure`), so this table covers only a shard that answered.
export const SHARD_EXIT_OK = 0;
export const SHARD_EXIT_FAILED = 1;
export const SHARD_EXIT_CHECK_REFUSED = 2;
export const SHARD_EXIT_PUSH_REFUSED = 3;

export type ShardExitCode = typeof SHARD_EXIT_OK | typeof SHARD_EXIT_FAILED | typeof SHARD_EXIT_CHECK_REFUSED | typeof SHARD_EXIT_PUSH_REFUSED;

/** What each exit code means, for a person: one fixed sentence a code, which the shard's last event carries and its job summary leads with. */
export const SHARD_EXIT_MEANS = {
  [SHARD_EXIT_OK]: "no task failed",
  [SHARD_EXIT_FAILED]: "a task or the shard itself failed, and a person reads why",
  [SHARD_EXIT_CHECK_REFUSED]: "a gardener check refused the shard, and a person fixes the cause",
  [SHARD_EXIT_PUSH_REFUSED]: "every push failed, and main refused the last one",
} as const satisfies Record<ShardExitCode, string>;

// The parts of an ending the code is read from, so a run that lands nothing is coded by the same rule.
type Ending = Pick<RunGardenerShardResult, "landing" | "stopped_because" | "over_budget"> & Readonly<{
  finished: readonly Pick<RunGardenerShardResult["finished"][number], "outcome">[];
}>;

/**
 * The exit code of a shard that answered: a refusing check is 2; a push main refused is 3; a listing that failed, a
 * crash, a task that failed or a download over the budget is 1; anything else, a landing that came to rest or one
 * that main's own movement ended, is 0.
 */
export function exitCodeOf(shard: Ending): ShardExitCode {
  if (shard.stopped_because === "check-refused") return SHARD_EXIT_CHECK_REFUSED;
  if (shard.landing === "refused") return SHARD_EXIT_PUSH_REFUSED;
  const stopped = shard.stopped_because !== null;
  return stopped || shard.over_budget || shard.finished.some(each => each.outcome === "failed") ? SHARD_EXIT_FAILED : SHARD_EXIT_OK;
}

/** The level a shard's last event is logged at: an error when the code is not 0, a warning when main moved on and nothing landed, information otherwise. */
export function severityOf(shard: Pick<Ending, "landing">, code: ShardExitCode): "info" | "warning" | "error" {
  if (code !== SHARD_EXIT_OK) return "error";
  return shard.landing === "stale" || shard.landing === "lost" ? "warning" : "info";
}
