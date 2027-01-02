/** What did one Gardener pass see, take and leave for the next pass? */
import type { GardenerFault, PeriodsTaken, Recovery, StopReason, TaskOutcome } from "@idhazh/common-contracts";

// The fields mirror the persisted row and the finished-task event, so the shard maps a pass onto them one to one.
export type Pass = Readonly<{
  collection: string;
  since: string | null;
  until: string | null;
  // The most one pass may take. Null is no ceiling at all, and 0 is a survey.
  ceiling: number | null;
  dry_run: boolean;
  seen: number;
  selected: number;
  // The ids in the order they went. The same list on both sides of `dry_run`: the list a dry run prints is
  // the list a live pass removes, member for member.
  taken: readonly string[];
  // Files the pass wrote, or would have written on a dry run, repository-relative and POSIX.
  written: readonly string[];
  bytes_freed: number;
  stopped_because: StopReason;
  resume_from: string | null;
  // Raw report files a task filed through the ledger door into a ledger its declaration appends to. They are
  // held to that ledger's wake-day folder rather than to what the task owns, and land whatever `dry_run` says.
  appended: readonly string[];
  // The newest UTC day through which every member was handled, on a pass that walked from a mark; else null.
  handled_through: string | null;
  // Why the pass stopped when a fault stopped it; null on a pass that ran out or met its ceiling.
  fault: GardenerFault | null;
  // Every fault the pass recorded instead of stopping, in the order it met them.
  recovered: readonly Recovery[];
  // The word for a pass that found nothing to do, which only the pass can choose.
  idle_outcome: TaskOutcome;
  pages_read: number | null;
  // What a compaction did, period by period; null for every other pass.
  periods: PeriodsTaken | null;
  // Bytes of the ledger data files the task keeps, totalled at the end of the pass. Null for a pass that does not total
  // them: any pass that is not a compaction, and a compaction that could not.
  stored_bytes: number | null;
}>;

type PassDefaults =
  | "written" | "appended" | "handled_through" | "fault" | "recovered" | "idle_outcome" | "pages_read" | "periods" | "stored_bytes";

export type PassFields = Omit<Pass, PassDefaults> & Partial<Pick<Pass, PassDefaults>>;

/** A pass from the fields a pass always says; the ones only some passes say are empty unless given. */
export function createPass(fields: PassFields): Pass {
  return {
    written: [], appended: [], handled_through: null, fault: null, recovered: [], idle_outcome: "not-due",
    pages_read: null, periods: null, stored_bytes: null, ...fields,
  };
}

/** Whether the pass deleted anything. */
export function passChanged(pass: Pass): boolean {
  return pass.taken.length > 0 && !pass.dry_run;
}

/**
 * Whether running the pass again would take anything else. Read off why the pass stopped rather than off the
 * resume point: a pass that failed before it could name a member has no resume point and still has everything left.
 */
export function passHasMoreToDo(pass: Pass): boolean {
  return pass.stopped_because !== "exhausted";
}

/**
 * A pass stopped part way. `so_far` says what it had already taken, and why it stopped. Thrown rather than
 * returned, because a stopped pass is not a clean one; carried rather than bare, because the caller still has to
 * know that members 1 to N are gone and which one to retry. `cause` is the error that stopped it, and the
 * message says nothing of what that error said.
 */
export class PruneInterruptedError extends Error {
  readonly so_far: Pass;

  constructor(soFar: Pass, cause: unknown) {
    const where = soFar.resume_from === null
      ? "the next pass starts again from the oldest member the window holds"
      : `the next pass resumes at ${soFar.resume_from}`;
    const how = soFar.stopped_because === "failed" ? "failed" : "was deferred";
    const named = soFar.fault === null ? "" : ` (${soFar.fault})`;
    const kept = soFar.dry_run ? "It was a dry run, so none was deleted" : "Those are gone";
    super(`${soFar.collection}: the pass ${how}${named} after ${soFar.taken.length} members. ${kept}; ${where}`, { cause });
    this.name = "PruneInterruptedError";
    this.so_far = soFar;
  }
}
