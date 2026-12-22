/** How does a failure after a pass has deleted carry what the pass already did? */
import { stopFor } from "@idhazh/common-contracts";
import { classifyError, faultOf } from "./classify-task-error";
import { PruneInterruptedError } from "./declare-task-pass";
import type { Pass } from "./declare-task-pass";

// A task that fails after its deletions - in the report it files about them - must not read as one that deleted
// nothing: those members are gone, and a shard that lands a record saying none were taken would lose them from it.
// The failure is read once for what it means and the pass so far is stopped by that, never by less, exactly as a
// failure inside the walk is, so the shard lands the deletions and the record says how the task ended.

/** The pass so far, stopped by `failure` for what it means, thrown by whoever caught it. */
export function interruptPassAfter(pass: Pass, failure: unknown): PruneInterruptedError {
  const fault = faultOf(classifyError(failure));
  return new PruneInterruptedError({ ...pass, stopped_because: stopFor(fault), fault }, failure);
}
