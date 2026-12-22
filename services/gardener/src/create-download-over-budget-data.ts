/** What does the event say when a download stops a step: how much the period needs, how much is left, and whether a later wake can take it? */
import type { GardenerEventData } from "@idhazh/common-contracts";
import { TaskInputError } from "./declare-task-errors";
import type { OverBudget } from "./fit-periods-to-budgets";
import { BYTES_PER_MEGABYTE } from "./read-download-budget";

/**
 * The data of the event a download over the shard's budget is said by, an error when no later wake could take the
 * period and information otherwise. Only the download budget has an event of its own.
 */
export function createDownloadOverBudgetData(ledger: GardenerEventData<"DownloadOverBudget">["ledger"], over: OverBudget): GardenerEventData<"DownloadOverBudget"> {
  if (over.budget !== "bytes") throw new TaskInputError(`only a download over the budget is said by this event, not ${over.budget}`);
  return {
    severity: over.stop.because === "failed" ? "error" : "info",
    ledger,
    resume_from: over.stop.resume_from,
    needed_bytes: over.needed,
    room_bytes: over.room,
    max_downloaded_mb: Math.floor(over.whole / BYTES_PER_MEGABYTE),
    stopped_because: over.stop.because,
  };
}
