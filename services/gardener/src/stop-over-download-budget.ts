/** Where does a period whose download does not fit the shard's budget stop its step, and what is said of it? */
import type { GardenerEventData } from "@idhazh/common-contracts";
import { createDownloadOverBudgetData } from "./create-download-over-budget-data";
import { stopAtCeiling, stopForFault, type Stop } from "./declare-compaction-stop";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { OverBudgetError } from "./declare-task-errors";

/** A download too large for the whole budget could never be fetched, so a person must act on it; else a later wake takes it. */
export function stopOverDownloadBudget(
  emit: EmitGardenerEvent, ledger: GardenerEventData<"DownloadOverBudget">["ledger"], covers: string, error: OverBudgetError,
): Stop {
  const stop = error.needed > error.budget ? stopForFault(covers, "manual-action") : stopAtCeiling(covers);
  emit("DownloadOverBudget", createDownloadOverBudgetData(ledger, {
    budget: "bytes", stop, needed: error.needed, room: error.room, whole: error.budget,
  }));
  return stop;
}
