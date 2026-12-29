/** How does one control task run under the machine's measurement, exactly once, with its outcome left as the work made it? */
import { runMachineTelemetry } from "@idhazh/host-probes/machine-telemetry";
import type { FingerprintCaptureStatus, RecordedOpening } from "@idhazh/host-probes/machine-telemetry";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { linkKeptOpening } from "./link-kept-opening";
import { CONTROL_PIPELINE, nameControlOpening, nameControlTask } from "./name-control-evidence";
import type { ControlJob, ControlOperation, ExpectedControlFile } from "./name-control-evidence";

/** What the work did, from its one run: the value it returned, or the very error it threw. */
export type HeldOutcome<T> = { readonly value: T } | { readonly error: unknown };

export type ControlEvidence = {
  readonly opening: ExpectedControlFile;
  readonly task: ExpectedControlFile;
  /** The completed files the machine listener wrote, in its private state root: the opening first when there is one. */
  readonly files: readonly PersistedLedgerFile[];
  /** The opening's unit the task reading links to, and null when the reading is unlinked. */
  readonly hostUnitId: string | null;
  readonly fingerprint: FingerprintCaptureStatus;
  /** True when the process could not be profiled, so the reading has no CPU or memory cells. */
  readonly profileFailed: boolean;
  /** False when the opening was filed and the task reading could not be: `files` then holds the opening alone. */
  readonly readingRecorded: boolean;
};

export type MeasuredControlTask<T> = {
  readonly outcome: HeldOutcome<T>;
  /**
   * What survived of the measurement: all of it, the opening alone (`readingRecorded` false) when the reading could not be
   * recorded after the opening was filed, and undefined when nothing did. Either way the work still ran, once, and
   * `outcome` says what it did.
   */
  readonly evidence: ControlEvidence | undefined;
};

/**
 * Run `work` inside one measurement and say what it did. The work runs once however measuring goes: a measurement that
 * cannot start leaves the work to run unmeasured, one that fails after the work ran leaves the work's own outcome, and
 * a work error comes back as the error itself. Nothing here writes to a log or reads a path from the work.
 */
export async function measureControlTask<T>(input: {
  root: string;
  /** The role's private folder and the machine listener's private state root, both absolute. */
  directory: string;
  stateRoot: string;
  run: ServerRun;
  control: { readonly run_id: string };
  revision: string;
  job: ControlJob;
  operation: ControlOperation;
  signal: AbortSignal;
  work: (signal: AbortSignal) => Promise<T>;
  /**
   * The bundle that keeps this runner's opening, filed by an earlier operation of it. Given, nothing is captured: the
   * reading links to that opening, or to none when the bundle has none, and an opening it cannot vouch for leaves the
   * work unmeasured.
   */
  linkFrom?: string;
}): Promise<MeasuredControlTask<T>> {
  const opening = nameControlOpening(input.job, { run_id: input.control.run_id, attempt: input.run.attempt, revision: input.revision });
  const task = nameControlTask(opening, input.operation);
  const taskName = task.writer.task_name;
  const openingTaskName = opening.writer.task_name;
  if (taskName === null || openingTaskName === null) throw new TypeError("The opening and the task of a measured control task are named");

  let running: Promise<HeldOutcome<T>> | undefined;
  const runOnce = (signal: AbortSignal): Promise<HeldOutcome<T>> => running ??= (async () => {
    try { return { value: await input.work(signal) }; }
    catch (error) { return { error }; }
  })();

  // Told as soon as the opening is filed and verified: a reading that cannot be recorded afterwards rejects the call, with no file.
  const filed: { opening?: RecordedOpening } = {};
  try {
    const linked = input.linkFrom === undefined ? undefined
      : await linkKeptOpening({ root: input.root, bundleRoot: input.linkFrom, stateRoot: input.stateRoot, opening });
    const telemetry = await runMachineTelemetry({
      root: input.root, directory: input.directory, stateRoot: input.stateRoot, date: opening.date, run: input.run, signal: input.signal,
      // A runner opens under its job's name and times one operation of it, so the recorder is told both.
      opening_task_name: openingTaskName,
      ...(linked === undefined ? {} : { linked_opening: linked }),
      onOpeningRecorded: recorded => { filed.opening = recorded; },
      // The squash does its work in git processes, so this process's own CPU and memory would not be the task's.
      profile: input.operation === "squash-main-history" ? "machine-only" : "machine-and-process",
      execution: {
        run_id: input.control.run_id, attempt: input.run.attempt, pipeline_name: CONTROL_PIPELINE, task_name: taskName,
        shard: 0, git_sha: input.revision, job: input.job,
      },
      executeTask: async signal => {
        const held = await runOnce(signal);
        // The work's error is what the row records as `error`; it is returned unchanged below.
        if ("error" in held) throw held.error;
      },
    });
    return {
      outcome: await runOnce(input.signal),
      evidence: {
        opening, task, files: telemetry.machineFiles, hostUnitId: telemetry.hostUnitId, fingerprint: telemetry.fingerprintStatus,
        profileFailed: telemetry.profileStatus === "failed", readingRecorded: true,
      },
    };
  } catch {
    // Measuring failed before the work, or after it. Either way the work's own outcome is the answer, from its one run.
    // An opening already filed is a whole, verified file without the reading, so it is kept alone.
    const outcome = await runOnce(input.signal);
    const { opening: recorded } = filed;
    return {
      outcome,
      evidence: recorded === undefined ? undefined : {
        opening, task, files: [recorded.file], hostUnitId: recorded.hostUnitId, fingerprint: "recorded", profileFailed: false,
        readingRecorded: false,
      },
    };
  }
}
