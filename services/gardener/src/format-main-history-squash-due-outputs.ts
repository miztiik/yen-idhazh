/** How does the due answer read as the history job's step-output lines? */
import type { MainHistorySquashDue } from "./get-main-history-squash-due";

/**
 * The lines the history job appends to its step outputs and reads by name. The key names and their order are
 * wire format: the workflow reads `due`, `last_run` and `lifecycle_status` by name, and a person reads the
 * rest in the log. `never` is how a squash that has not run yet is spelled.
 */
export function formatMainHistorySquashDueOutputs(answer: MainHistorySquashDue): readonly string[] {
  return [
    `due=${String(answer.due)}`,
    `keep_days=${answer.keep_days}`,
    `today=${answer.today}`,
    `boundary=${answer.boundary}`,
    `last_run=${answer.last_run ?? "never"}`,
    `lifecycle_status=${answer.lifecycle_status}`,
  ];
}
