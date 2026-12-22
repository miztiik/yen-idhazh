/** Which writer does each machine file of one shard have? */
import { AccountingDaySchema, HOST_FINGERPRINT_PRODUCER, WriterIdentitySchema } from "@idhazh/common-contracts";
import { SHARD_JOB } from "./declare-shard-run";
import { CONTROL_PIPELINE, CONTROL_TASK_PRODUCER, nameExpectedFile } from "./name-control-evidence";
import type { ControlRun, ExpectedControlFile } from "./name-control-evidence";

// These are the writers `idhazh.gardener.performance` makes. The UTC day is the one the wake's run id names.

/** The opening fingerprint of a shard's runner, filed under the shard job's own name. */
export function nameShardOpening(run: ControlRun, shard: number): ExpectedControlFile {
  const writer = WriterIdentitySchema.parse({
    run_id: run.run_id, attempt: run.attempt, job: SHARD_JOB, pipeline_name: CONTROL_PIPELINE, task_name: SHARD_JOB, shard,
    producer: HOST_FINGERPRINT_PRODUCER, git_sha: run.revision,
  });
  return nameExpectedFile(writer, AccountingDaySchema.parse(run.run_id.slice(0, 10)), "host-fingerprint");
}

/** One task's reading, filed beside the opening of the shard that ran it. */
export function nameShardTask(opening: ExpectedControlFile, task: string): ExpectedControlFile {
  const { run_id, attempt, shard, git_sha } = opening.writer;
  const writer = WriterIdentitySchema.parse({
    run_id, attempt, job: null, pipeline_name: CONTROL_PIPELINE, task_name: task, shard,
    producer: CONTROL_TASK_PRODUCER, git_sha,
  });
  return nameExpectedFile(writer, opening.date, "task-performance");
}
