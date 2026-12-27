/** Which fingerprint and task-performance rows does a narration run leave, without risking the run? */
import { join, resolve } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import type { HostHardwareRow, TaskPerformanceRow } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { withMachineSession } from "@idhazh/host-probes/machine-session";
import { readVerifiedHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";

export const PIPELINE_NAME = "narrate-digest";

export type Measure = <T>(task: string, run: () => Promise<T>) => Promise<T>;
export type Telemetry = {
  date: string; host_unit_id: string | null; files: PersistedLedgerFile[];
  host: HostHardwareRow | null; tasks: TaskPerformanceRow[];
};

const warn = (stage: string, error: unknown) =>
  writeLogLine(`::warning title=Narration telemetry::${stage}: ${error instanceof Error ? error.message : "unknown error"}`);

export async function measureNarration<T>(input: {
  root: string; directory: string; runId: string; attempt: number; revision: string; job: string | null;
  work: (measure: Measure) => Promise<T>;
}): Promise<{ result: T; telemetry: Telemetry }> {
  const date = new Date().toISOString().slice(0, 10);
  const directory = resolve(input.root, input.directory);
  const stateRoot = join(directory, "state");
  const telemetry: Telemetry = { date, host_unit_id: null, files: [], host: null, tasks: [] };
  const execution = {
    run_id: `${date}-${input.runId}`, attempt: input.attempt, pipeline_name: PIPELINE_NAME, shard: 0,
    git_sha: input.revision, job: input.job,
  };
  let done: { result: T } | undefined;
  let started = false;
  try {
    await withMachineSession({
      root: input.root, directory: join(directory, "listener"), stateRoot, date,
      run: { run_id: input.runId, attempt: input.attempt, started_at: new Date().toISOString(), context: createRootContext() },
      execution, awaitRequestSettlement: true,
      use: async session => {
        try {
          const opening = await session.captureOpening(PIPELINE_NAME);
          if (opening) {
            telemetry.files.push(opening.file);
            telemetry.host_unit_id = opening.hostUnitId;
            telemetry.host = (await readVerifiedHostFingerprintFile({
              stateRoot, configRoot: join(input.root, "config"), date,
              execution: { ...execution, task_name: PIPELINE_NAME }, receipt: opening.file,
            })).row;
          }
        } catch (error) {
          warn("host fingerprint", error);
        }
        const measure: Measure = async (task, run) => {
          let outcome: { value: Awaited<ReturnType<typeof run>> } | undefined;
          try {
            const timed = await session.timeTask({
              task_name: task, hostUnitId: telemetry.host_unit_id, profile: "machine-and-process",
              executeTask: async () => {
                outcome = { value: await run() };
              },
            });
            if (timed.taskError) throw timed.taskError.cause;
            telemetry.files.push(...timed.performanceFiles);
            if (timed.performanceRow) telemetry.tasks.push(timed.performanceRow);
          } catch (error) {
            // Work that finished keeps its result even when its reading could not be recorded.
            if (!outcome) throw error;
            warn(task, error);
          }
          return outcome!.value;
        };
        started = true;
        done = { result: await input.work(measure) };
      },
    });
  } catch (error) {
    if (done) warn("machine listener", error);
    else if (started) throw error;
    else {
      warn("machine listener", error);
      done = { result: await input.work((_task, run) => run()) };
    }
  }
  return { result: done!.result, telemetry };
}
