/** Capture a pinned host fingerprint and record terminal workflow-task performance over machine:8788, profiled when asked. */
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import type { MachineTelemetryExecution, RecordedOpening } from "./capture-host-fingerprint";
import { reportMachineTelemetryFailure, withMachineSession } from "./open-machine-session";
import type { ProcessProfileScope, ProcessProfileStatus } from "./open-machine-session";

export {
  captureMachineFingerprint,
  loadHostFingerprintRegistration,
  readVerifiedHostFingerprintFile,
  verifyHostFingerprintFile,
} from "./capture-host-fingerprint";
export type { MachineTelemetryExecution, RecordedOpening, ProcessProfileScope, ProcessProfileStatus };

/** `linked`: this call captured nothing, because the runner's opening is an earlier call's to file. */
export type FingerprintCaptureStatus = "recorded" | "disabled" | "failed" | "linked";

export type MachineTelemetryResult<T> = {
  result: T | undefined;
  taskError: { cause: unknown } | undefined;
  machineFiles: PersistedLedgerFile[];
  hostUnitId: string | null;
  fingerprintStatus: FingerprintCaptureStatus;
  profileStatus: ProcessProfileStatus;
};

export async function runMachineTelemetry<T>(input: {
  root: string;
  directory: string;
  stateRoot: string;
  date: string;
  run: ServerRun;
  execution: MachineTelemetryExecution;
  /** The task name the opening fingerprint is filed under, when it is not the guarded task's: a runner opens as its job and times one operation of it. */
  opening_task_name?: string;
  /**
   * Told once, as soon as the opening fingerprint is written and verified, before the guarded task runs. A recording that fails
   * rejects the whole call and returns no file, so a caller that wants the opening kept in that case keeps it from here. It runs
   * outside the fingerprint's own guard and must not throw: one that does rejects the call as any other failure would.
   */
  onOpeningRecorded?: (opening: RecordedOpening) => void;
  /**
   * Given, this call captures no fingerprint: the runner's opening is an earlier call's, and its file is the caller's to
   * have in `stateRoot`, where the recorder verifies it. The reading links to the unit named here, or to none when the
   * runner has no opening.
   */
  linked_opening?: { hostUnitId: string | null };
  /** Given, this process is profiled while the task runs and the reading carries its CPU and memory. Linux only. */
  profile?: ProcessProfileScope;
  signal?: AbortSignal;
  executeTask: (signal: AbortSignal) => Promise<T>;
}): Promise<MachineTelemetryResult<T>> {
  const { task_name, ...execution } = input.execution;
  let hostUnitId: string | null = input.linked_opening?.hostUnitId ?? null;
  let fingerprintStatus: FingerprintCaptureStatus = input.linked_opening === undefined ? "disabled" : "linked";
  const fingerprintFiles: PersistedLedgerFile[] = [];

  const timed = await withMachineSession({
    root: input.root, directory: input.directory, stateRoot: input.stateRoot, date: input.date, run: input.run, execution,
    use: async session => {
      let recordedOpening: RecordedOpening | undefined;
      if (input.linked_opening === undefined) {
        try {
          recordedOpening = await session.captureOpening(input.opening_task_name ?? task_name, input.signal);
        } catch (error) {
          fingerprintStatus = "failed";
          reportMachineTelemetryFailure("machine_telemetry_host_fingerprint_failed", input.execution, error);
        }
      }
      if (recordedOpening !== undefined) {
        hostUnitId = recordedOpening.hostUnitId;
        fingerprintStatus = "recorded";
        fingerprintFiles.push(recordedOpening.file);
        input.onOpeningRecorded?.(recordedOpening);
      }
      return session.timeTask({
        task_name, hostUnitId, profile: input.profile, signal: input.signal, executeTask: input.executeTask,
      });
    },
  });

  return {
    result: timed.result,
    taskError: timed.taskError,
    machineFiles: [...fingerprintFiles, ...timed.performanceFiles],
    hostUnitId,
    fingerprintStatus,
    profileStatus: timed.profileStatus,
  };
}
