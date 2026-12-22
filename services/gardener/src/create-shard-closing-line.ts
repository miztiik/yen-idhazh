/** Which one closed line ends the log of a shard that did not end well, and says why in words a person can search for? */
import { UNEXPECTED_FAILURE_CODE } from "./capture-gardener-failure";
import type { RunGardenerShardResult } from "./declare-run-gardener-shard";

type Stopped = Pick<RunGardenerShardResult, "check" | "stopped_because" | "error" | "where">;

const placeOf = (where: string | null): string => (where === null ? "" : ` at ${where}`);

/**
 * The line a shard that stopped before its commit came to rest ends with, in the style of the plan owner's: a
 * check's closed id with the task and path it names (`-` for none), or the type of the exception and where in the
 * code it was raised. Null for a shard that ran to its landing, whose summary and annotations say the rest. Every
 * word is closed, so no text a file, a task or an exception said can reach it.
 */
export function createShardClosingLine(shard: Stopped): string | null {
  if (shard.check !== null) return `CHECK_REFUSED ${shard.check.id} ${shard.check.task ?? "-"} ${shard.check.path ?? "-"}`;
  if (shard.stopped_because === "listing-failed") return `LISTING_FAILED ${shard.error ?? "Error"}${placeOf(shard.where)}`;
  if (shard.stopped_because === "crashed") return `${UNEXPECTED_FAILURE_CODE} ${shard.error ?? "Error"}${placeOf(shard.where)}`;
  return null;
}
