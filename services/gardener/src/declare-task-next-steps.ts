/** Which sentence does a person read for each way a task ended, each fault that stopped one and each recovery a pass made? */
import type { GardenerFault, RecoveryNote, TaskOutcome } from "@idhazh/common-contracts";

// A record stores one closed word, and a note for a period or member; an event carries the word. The sentence a
// person reads is written here and is never stored, so its wording can change with no migration. None says a
// member is gone, and none carries a value: the fields of the record and the event carry those, so a sentence can
// never disagree with them. Every table is total over its words, so a new word does not compile until it has one.

/** What a person reads for each fault word, beside where the pass stopped. */
export const FAULT_REASONS = {
  "raised": "a code defect stopped it, and the log names the error",
  "manual-action": "a known refusal needs a person's action before the next wake can continue",
  "api-unavailable": "GitHub's API did not answer, so the next wake asks again",
  "range-starts-late": "the range named starts after a period that is ready before it; widen the range to include it",
  "no-month-to-reopen": "a raw day sits in a month no monthly entry names, so there is no month to re-open; its files wait for a person",
  "packed-file-unreadable": "a packed file it would settle a re-run or a late file into cannot be read or is not there; restore it from git history",
} as const satisfies Record<GardenerFault, string>;

/** What a person reads for each recovery note, beside the period or member it names. */
export const RECOVERY_NOTES = {
  "repacked-from-raw": "packed again from its raw files, because no index named it",
  "recorded-lost": "recorded lost, because nothing was left to rebuild it from",
  "reopened-month": "re-opened to settle raw files that landed after it closed",
  "index-rebuilt": "its own packed file adopted, because no index named it",
  "set-aside": "a file it could not read was set aside: moved to the set-aside folder, or left where it is in a planner ledger",
  "carried-over": "too many raw files for one pass, so the newest wait for the next wake",
  "not-deletable": "GitHub would not delete it, so the pass went on",
} as const satisfies Record<RecoveryNote, string>;

// A dry run names the setting that makes a task live: `dry_run` in the task's own declaration, because the
// Gardener takes no flag for that. The same sentence ties a compaction's old months and raw days to
// `month_deletes_dry_run`, because a live compaction whose monthly window only reports ends `dry-run` too.
/** What happens next, for each way a task can end. A task a fault stopped is told its fault's own sentence instead. */
export const TASK_NEXT_STEPS = {
  "failed": "a code defect stopped it, and the next wake tries again",
  "deferred": "a cause outside the code stopped it, and the next wake resumes",
  "dry-run": "nothing was changed: it only named the work it found. Set dry_run: false in config/gardener/<task>.json to let it do that work, except that a compaction keeps the old months and raw days it found until month_deletes_dry_run: false is set there too",
  "ceiling": "it stopped at its ceiling, and the next wake goes on from there",
  "done": "it finished its work for this wake, and the next wake takes what reaches its line by then",
  "empty": "the ledger holds nothing to work on yet",
  "not-due": "nothing has reached its line yet",
  "outside-range": "nothing that may be taken is inside the range named; widen it, or run the task without one",
} as const satisfies Record<TaskOutcome, string>;

/** What happens next, for a person: the fault's own sentence when one stopped the task. */
export function nextStepOf(outcome: TaskOutcome, fault: GardenerFault | null): string {
  return fault === null ? TASK_NEXT_STEPS[outcome] : FAULT_REASONS[fault];
}
