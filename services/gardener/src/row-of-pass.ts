/** Which row does one pass leave in the Gardener's record, under the name and identity of the run that took it? */
import { COLLECTION_PRUNE_ROW_VERSION, CollectionPruneRowSchema } from "@idhazh/common-contracts";
import type { CollectionPruneRow } from "@idhazh/common-contracts";
import type { TaskContext } from "./declare-task-context";
import type { Pass } from "./declare-task-pass";

export type PassRowInput = Readonly<{
  // The task, as its declaration is named.
  task: string;
  // Where the task ran: the day, the run, the attempt, the job and the shard the row names.
  context: TaskContext;
  durationMs: number;
  // The UTC instant the shard finished its work, to the second, as `YYYY-MM-DDTHH:MM:SSZ`.
  workEndedAt: string;
  // What the folders the shard's tasks own weighed at its commit, or null when nobody weighed them.
  coneBytes: number | null;
  // What the shard's tasks downloaded to read, or null when nobody measured it.
  downloadedBytes: number | null;
}>;

/**
 * The pass as the persisted shape. A pass knows what it walked; which run, attempt, job and shard it ran in, how
 * long it took, when the shard finished its work and what the shard weighed and downloaded are the runner's to
 * say, so the runner hands them in. `deleted` counts what was taken, on a dry run too: a dry run reports the
 * members a live pass would take. The row's own contract holds its twelve rules, so a pass that breaks one is
 * refused here and never written.
 */
export function rowOfPass(pass: Pass, input: PassRowInput): CollectionPruneRow {
  const { context } = input;
  return CollectionPruneRowSchema.parse({
    version: COLLECTION_PRUNE_ROW_VERSION,
    date: context.today,
    task: input.task,
    run_id: context.run_id,
    attempt: context.attempt,
    job: context.job,
    shard: context.shard,
    since: pass.since,
    until: pass.until,
    max_deletes_per_run: pass.ceiling,
    dry_run: pass.dry_run,
    candidates_seen: pass.seen,
    selected: pass.selected,
    deleted: pass.taken.length,
    bytes_freed: pass.bytes_freed,
    stopped_because: pass.stopped_because,
    fault: pass.fault,
    recovered: [...pass.recovered],
    resume_from: pass.resume_from,
    handled_through: pass.handled_through,
    duration_ms: input.durationMs,
    work_ended_at: input.workEndedAt,
    cone_bytes: input.coneBytes,
    downloaded_bytes: input.downloadedBytes,
  });
}
