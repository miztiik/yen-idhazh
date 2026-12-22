/** Which writer, artifact name and receipt path does each gardener control-runner evidence file have? */
import { AccountingDaySchema, HOST_FINGERPRINT_PRODUCER, PositiveCountSchema, RunIdSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";

// Every name here is the one `idhazh.gardener.control_fingerprints` and `idhazh.telemetry.machine_evidence` make, and
// `test_control_evidence_names_parity.py` holds the two to each other. A runner that named a file differently would
// leave a bundle the other language refuses by name, so these are protocol, not choices.

/** The pipeline every control-runner reading is filed under. */
export const CONTROL_PIPELINE = "gardener";
/** The producer of a task reading. It is part of the shared writer's work-unit identity, so a recorder cannot pick another. */
export const CONTROL_TASK_PRODUCER = "host-probes";

export const CONTROL_JOBS = ["plan", "history", "publish-fingerprints"] as const;
export type ControlJob = (typeof CONTROL_JOBS)[number];
/** The job that appends the others' evidence to main, and keeps evidence of its own beside it. */
export const APPEND_JOB = "publish-fingerprints" as const satisfies ControlJob;
/** The jobs whose bundles the append downloads, the ones that upload evidence. The append itself uploads none: its evidence is the bundle it keeps. */
export const UPLOADING_JOBS = ["plan", "history"] as const satisfies readonly ControlJob[];
export type UploadingJob = (typeof UPLOADING_JOBS)[number];
export const CONTROL_OPERATIONS = ["plan", "check-history-eligibility", "corpus-squash", "prepare-control-append"] as const;
export type ControlOperation = (typeof CONTROL_OPERATIONS)[number];

// The named workflow operations of each job. A bundle never supplies the list it is checked against.
export const CONTROL_OPERATIONS_OF = {
  plan: ["plan"],
  history: ["check-history-eligibility", "corpus-squash"],
  "publish-fingerprints": ["prepare-control-append"],
} as const satisfies Record<ControlJob, readonly ControlOperation[]>;

export type ControlLedger = "host-fingerprint" | "task-performance";

/** The identity a runner's evidence is filed under: its run, attempt and the commit it ran at. */
export type ControlRun = { readonly run_id: string; readonly attempt: number; readonly revision: string };

export type ExpectedControlFile = {
  readonly writer: WriterIdentity;
  /** The UTC day the run id names. It is never read from a clock, so a run that crosses midnight keeps one day. */
  readonly date: string;
  readonly ledger: ControlLedger;
  /** Where a bundle keeps this file's receipt, relative to the bundle. */
  readonly receipt: string;
};

// A writer that names its job and a task of another name is keyed by pipeline and task; every other writer is keyed
// by its job. This is the Python `task_key`, and the opening of each job (task named as its job) is the reason it exists.
function nameWriterKey(writer: WriterIdentity): string {
  const distinctJob = writer.task_name !== null && writer.job !== null && writer.job !== writer.task_name;
  if (writer.job !== null && !distinctJob) return writer.job;
  if (writer.pipeline_name === null || writer.task_name === null) throw new Error("A writer identity needs a job, or a pipeline and a task");
  return `${writer.pipeline_name}-${writer.task_name}`;
}

export function nameExpectedFile(writer: WriterIdentity, date: string, ledger: ControlLedger): ExpectedControlFile {
  return { writer, date, ledger, receipt: `machine-receipts/${date}/${nameWriterKey(writer)}-${writer.shard}-${ledger}.json` };
}

/** The opening fingerprint of one job's runner. */
export function nameControlOpening(job: ControlJob, run: ControlRun): ExpectedControlFile {
  const date = AccountingDaySchema.parse(run.run_id.slice(0, 10));
  const writer = WriterIdentitySchema.parse({
    run_id: run.run_id, attempt: run.attempt, job, pipeline_name: CONTROL_PIPELINE, task_name: job, shard: 0,
    producer: HOST_FINGERPRINT_PRODUCER, git_sha: run.revision,
  });
  return nameExpectedFile(writer, date, "host-fingerprint");
}

/** One operation's task reading, filed beside the opening of the runner that did it. */
export function nameControlTask(opening: ExpectedControlFile, operation: ControlOperation): ExpectedControlFile {
  const { run_id, attempt, shard, git_sha } = opening.writer;
  const writer = WriterIdentitySchema.parse({
    run_id, attempt, job: null, pipeline_name: CONTROL_PIPELINE, task_name: operation, shard,
    producer: CONTROL_TASK_PRODUCER, git_sha,
  });
  return nameExpectedFile(writer, opening.date, "task-performance");
}

/** The workflow artifact one job uploads its bundle as. */
export function nameControlArtifact(job: ControlJob, run_id: string, attempt: number): string {
  return `gardener-fingerprint-${job}-${RunIdSchema.parse(run_id)}-${PositiveCountSchema.parse(attempt)}`;
}

/** The only folder, from the repository root or a bundle root, a ledger's raw files of one UTC day may sit in. */
export function nameRawScope(ledger: ControlLedger, day: string): string {
  return `state/raw/${ledger}/${AccountingDaySchema.parse(day).replaceAll("-", "/")}`;
}
