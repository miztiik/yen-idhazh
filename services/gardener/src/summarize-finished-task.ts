/** Which counts and closed words of a finished task does the shard's reply carry, and which lists and sentences stay in the task's own event? */
import type { GardenerEventData } from "@idhazh/common-contracts";
import type { PeriodCounts, RecoveredSummary, TaskSummary } from "./declare-run-gardener-shard";

type Finished = GardenerEventData<"TaskFinished">;

// What a pass handled without stopping, one entry for each note in the order the pass first met it: the first subject
// it named under the note and how many it named. The summary page says exactly that, so nothing more is kept.
function summarizeRecoveries(recovered: Finished["recovered"]): RecoveredSummary[] {
  const byNote = new Map<string, { note: RecoveredSummary["note"]; first_subject: string; count: number }>();
  for (const { note, subject } of recovered) {
    const held = byNote.get(note);
    if (held === undefined) byNote.set(note, { note, first_subject: subject, count: 1 });
    else held.count += 1;
  }
  return [...byNote.values()];
}

function countPeriods(periods: NonNullable<Finished["periods"]>): PeriodCounts {
  return {
    days_packed: periods.days_packed.length, days_retaken: periods.days_retaken.length, months_closed: periods.months_closed.length,
    years_packed: periods.years_packed.length, years_expired: periods.years_expired.length, months_dropped: periods.months_dropped.length,
    raw_days_dropped: periods.raw_days_dropped.length, empty_periods: periods.empty_periods.length, lost_days: periods.lost_days.length,
    set_aside_paths: periods.set_aside_paths.length,
  };
}

/** The summary of one finished task: the cells that say how it ended, its two lists as counts and its recoveries and periods by count. */
export function summarizeFinishedTask(finished: Finished): TaskSummary {
  return {
    task: finished.task,
    outcome: finished.outcome,
    dry_run: finished.dry_run,
    collection: finished.collection,
    taken_count: finished.taken.length,
    written_count: finished.written.length,
    bytes_freed: finished.bytes_freed,
    stopped_because: finished.stopped_because,
    resume_from: finished.resume_from,
    fault: finished.fault,
    error: finished.error,
    where: finished.where,
    recovered: summarizeRecoveries(finished.recovered),
    periods: finished.periods === null ? null : countPeriods(finished.periods),
  };
}
