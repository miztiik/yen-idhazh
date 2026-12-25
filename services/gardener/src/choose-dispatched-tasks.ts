/** Which tasks may this wake's manual dispatch narrow the matrix to? */
import { GardenerDispatchRefusal } from "./declare-gardener-refusals";
import { MANUAL_DISPATCH_EVENT } from "./read-gardener-dispatch";
import type { GardenerDispatch } from "./read-gardener-dispatch";

// A protocol constant and not a knob: a telemetry-proof dispatch exists to prove the compaction of these
// two ledgers, host fingerprints and task performance, so it may pack only them and never a task list an
// operator typed in.
export const TELEMETRY_PROOF_TASKS: ReadonlySet<string> = new Set(["compact-host-fingerprint", "compact-task-performance"]);

/** The only tasks the dispatch lets the matrix run, or null when it narrows nothing. */
export function chooseDispatchedTasks(dispatch: GardenerDispatch): ReadonlySet<string> | null {
  if (dispatch.event !== MANUAL_DISPATCH_EVENT || !dispatch.telemetry_proof) return null;
  if (dispatch.force) throw new GardenerDispatchRefusal("telemetry_proof cannot be combined with force");
  return TELEMETRY_PROOF_TASKS;
}
