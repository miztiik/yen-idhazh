/** Into which ledger, and under which writer identity, does the telemetry aggregate file a summary through the ledger door? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS } from "@idhazh/ledger-file-writer";
import type { TaskContext } from "./declare-task-context";

// The ledger the summaries are filed into, which the task's declaration `appends_to`. Its declaration in the ledger
// writer says which contract reads each row and which of two rows of one key stays, so none of that is said again.
export const ITEM_HEALTH_SUMMARY = LEDGER_DECLARATIONS["item-health-summary"];
export const ITEM_HEALTH_SUMMARY_LEDGER = ITEM_HEALTH_SUMMARY.ledger;

// The writer's name is part of every summary file's unit id and of the envelope each reader of the ledger verifies,
// so it is the name the Python pass filed under and not a place in this code. It names the task: the module it ran
// as, below the package that held it.
export const ITEM_HEALTH_SUMMARY_PRODUCER = "gardener.tasks.telemetry_aggregate";

/** The identity of this pass as a writer: the run, the attempt, the job and shard it is, and the commit it runs at. */
export function summaryWriterOf(context: TaskContext): WriterIdentity {
  return {
    run_id: context.run_id, attempt: context.attempt, job: context.job, pipeline_name: null, task_name: null, shard: context.shard,
    producer: ITEM_HEALTH_SUMMARY_PRODUCER, git_sha: context.git_sha,
  };
}
