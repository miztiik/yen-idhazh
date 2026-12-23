/** What does the finished-task event say about one pass: how it ended, what it took and wrote, and what happens next? */
import { PeriodMaintenanceFailure } from "@idhazh/ledger-file-writer";
import { TaskFinishedDataSchema } from "@idhazh/common-contracts";
import type { GardenerEventData, GardenerSeverity, PrunableCollection, TaskOutcome } from "@idhazh/common-contracts";
import { classifyTaskOutcome } from "./classify-task-outcome";
import type { Pass } from "./declare-task-pass";
import { nextStepOf } from "./declare-task-next-steps";
import { nameErrorCause } from "./name-error-cause";

// A defect is an error, a cause outside the code a warning, and every other ending is information. Total over the
// words, so a new outcome does not compile until it says how loud it is.
const SEVERITY_OF = {
  "failed": "error",
  "deferred": "warning",
  "dry-run": "info",
  "ceiling": "info",
  "done": "info",
  "empty": "info",
  "not-due": "info",
  "outside-range": "info",
} as const satisfies Record<TaskOutcome, GardenerSeverity>;

export type FinishedTaskInput = Readonly<{
  // The task, as its declaration is named.
  task: string;
  durationMs: number;
  // What the task threw, if it threw: its event names the type and the place in this code, never its text.
  failure: unknown;
  // The GitHub collection a collection task takes from, which says that `taken` holds member ids and not files.
  collection: PrunableCollection | null;
}>;

/** The data of the event that says how one task ended, validated against the event's own schema. */
export function createTaskFinishedData(pass: Pass, input: FinishedTaskInput): GardenerEventData<"TaskFinished"> {
  const outcome = classifyTaskOutcome(pass);
  const { error, where } = nameErrorCause(input.failure);
  const writerFailure = input.failure instanceof PeriodMaintenanceFailure
    ? { stage: input.failure.stage, code: input.failure.code }
    : null;
  return TaskFinishedDataSchema.parse({
    severity: SEVERITY_OF[outcome],
    task: input.task,
    outcome,
    dry_run: pass.dry_run,
    seen: pass.seen,
    selected: pass.selected,
    collection: input.collection,
    taken: [...pass.taken],
    written: [...pass.written],
    bytes_freed: pass.bytes_freed,
    stopped_because: pass.stopped_because,
    resume_from: pass.resume_from,
    handled_through: pass.handled_through,
    fault: pass.fault,
    error,
    where,
    writer_failure: writerFailure,
    recovered: [...pass.recovered],
    next: nextStepOf(outcome, pass.fault),
    pages_read: pass.pages_read,
    duration_ms: input.durationMs,
    periods: pass.periods,
  });
}
