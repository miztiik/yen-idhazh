/** Which raw files would a dry run say it files the summary rows of item-health months in? */
import { createFileId, createUnitId } from "@idhazh/ledger-file-writer";
import type { ItemHealthSummaryRow } from "@idhazh/common-contracts";
import type { TaskContext } from "./declare-task-context";
import { ITEM_HEALTH_SUMMARY_LEDGER, summaryWriterOf } from "./declare-summary-writer";
import { rawDayFolderOf } from "./name-raw-day-folder";
import type { DoorLedger } from "./read-door-ledger";

// A dry run writes nothing, so it can name only where each file would go. The day folder is real. The file's name is
// the one the door would mint for this run's unit of that day if it were written at the epoch: a name in the door's
// own grammar, and the same for every dry run of one run, which a name from the clock could not be.
function plannedFileIdOf(context: TaskContext, day: string): string {
  const writer = summaryWriterOf(context);
  const unit = createUnitId({
    ledger: ITEM_HEALTH_SUMMARY_LEDGER, covers: day, runId: writer.run_id, job: writer.job, pipelineName: writer.pipeline_name,
    taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
  return createFileId({ unit, attempt: writer.attempt, writtenAtMs: 0 });
}

/** One path for each UTC day the rows name, oldest first, repository-relative and POSIX. */
export function planItemHealthSummaryFiles(context: TaskContext, summary: DoorLedger, rows: readonly ItemHealthSummaryRow[]): string[] {
  return [...new Set(rows.map(row => row.date))].sort()
    .map(day => `${rawDayFolderOf(summary.folders, day)}/${plannedFileIdOf(context, day)}.${summary.door.ledgerSettings.format}`);
}
