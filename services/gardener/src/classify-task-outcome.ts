/** Which one word says how a task's pass ended? */
import type { TaskOutcome } from "@idhazh/common-contracts";
import type { Pass } from "./declare-task-pass";

/**
 * The first of the outcome words that holds. A fault first, then work only reported, then the ceiling, then work
 * done. Work was found when the window held a member or the pass wrote, or would write, a file; it was carried
 * out when a live pass took, wrote or recovered something. A report a task files every pass is not work.
 * Otherwise the pass's own idle word, which only the pass can choose.
 */
export function classifyTaskOutcome(pass: Pass): TaskOutcome {
  if (pass.stopped_because === "failed") return "failed";
  if (pass.stopped_because === "deferred") return "deferred";
  const found = pass.selected > 0 || pass.written.length > 0;
  const carried = !pass.dry_run && (pass.taken.length > 0 || pass.written.length > 0 || pass.recovered.length > 0);
  if (found && !carried) return "dry-run";
  if (pass.stopped_because === "ceiling") return "ceiling";
  if (found) return "done";
  return pass.idle_outcome;
}
