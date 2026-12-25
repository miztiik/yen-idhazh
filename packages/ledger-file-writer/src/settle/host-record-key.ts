/** What makes two host rows the same record: the task they measured or, before tasks existed, the job? */
import { SettleRefused } from "./settle-refused";

/** The identity cells every host row shape declares; a legacy row declares a job and no pipeline or task. */
export type HostIdentityCells = Readonly<{
  date: string;
  run_id: string;
  shard: number;
  job?: string | null;
  pipeline_name?: string | null;
  task_name?: string | null;
}>;

/**
 * Port of `host_record_key`: generic task identity is kept apart from the legacy job namespace, so a keyed row from one
 * task never supersedes another's, even when an old file labelled both with one job. A row naming only one of pipeline and
 * task, or neither without a job, is refused.
 */
export function hostRecordKey(row: HostIdentityCells): string[] {
  const { date, run_id: runId, shard, job = null, pipeline_name: pipeline = null, task_name: task = null } = row;
  if (pipeline !== null && task !== null) return [date, runId, pipeline, task, String(shard)];
  if (job === null || pipeline !== null || task !== null) {
    throw new SettleRefused("incomplete-host-identity", "host-fingerprint");
  }
  return [date, runId, job, String(shard)];
}
