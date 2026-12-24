/** How does one shard run its tasks under the machine's measurement, once, and what evidence does that leave for its commit? */
import { join } from "node:path";
import type { MachineSession } from "@idhazh/host-probes/machine-session";
import type { RecordedOpening } from "@idhazh/host-probes/machine-telemetry";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { writeGardenerDiagnostic } from "./declare-gardener-diagnostics";
import { SHARD_JOB } from "./declare-shard-run";
import type { ShardRun } from "./declare-shard-run";
import { CONTROL_PIPELINE } from "./name-control-evidence";
import type { PlacedEvidence } from "./place-shard-evidence";
import type { RunTasksStartup } from "./read-gardener-startup";
import type { RanTask } from "./run-one-task";
import { MACHINE_STATE_FOLDER } from "./run-measured-control-task";
import type { TimeTask } from "./run-shard-tasks";

type ShardMeasurementModules = readonly [typeof import("@idhazh/host-probes/machine-session"), typeof import("./place-shard-evidence")];

/** A shard's run, and the step that puts the evidence it left into the checkout: undefined when there is none, never a throw. */
export type MeasuredShard = Readonly<{ ran: ShardRun; placeEvidence: () => Promise<PlacedEvidence | undefined> }>;

/**
 * The modules that need the machine packages. They load only when a shard is measured, so a shard whose runner could
 * not install those packages still runs, unmeasured. A caller can supply its own loader to say what a runner without
 * them does.
 */
export function loadShardMeasurementModules(): Promise<ShardMeasurementModules> {
  return Promise.all([import("@idhazh/host-probes/machine-session"), import("./place-shard-evidence")]);
}

// Time each task on the session and keep the files its reading was written to. The task runs once however timing goes.
function timeEachTask(session: MachineSession, hostUnitId: string | null, recorded: { name: string; file: PersistedLedgerFile }[]): TimeTask {
  return async (name, run) => {
    let held: Promise<RanTask> | undefined;
    const runOnce = (): Promise<RanTask> => held ??= run();
    try {
      const timed = await session.timeTask({
        task_name: name, hostUnitId, profile: "machine-and-process", executeTask: () => runOnce(),
        // The row says how the task ended in the task-performance contract's words.
        outcomeOf: ({ pass }) => pass.stopped_because === "failed" ? "error" : pass.stopped_because === "deferred" ? "cancelled" : "success",
      });
      recorded.push(...timed.performanceFiles.map(file => ({ name, file })));
      if (timed.profileStatus === "failed") writeGardenerDiagnostic("GARDENER_PROFILE_FAILED");
    } catch {
      writeGardenerDiagnostic("GARDENER_MEASURE_FAILED");
    }
    return runOnce();
  };
}

/**
 * Run `runTasks` once on one machine listener, with one opening fingerprint and one timed reading for each task, and hand
 * back what it came to, or throw what it throws. Whatever fails while measuring is a closed warning on the child's stderr
 * and never changes the run: a shard the runner cannot measure is the same shard, unmeasured.
 */
export async function measureShardTasks(input: {
  root: string;
  startup: Pick<RunTasksStartup, "directory" | "revision" | "run" | "run_id">;
  shard: number;
  runTasks: (timeTask?: TimeTask) => Promise<ShardRun>;
  load?: () => Promise<ShardMeasurementModules>;
}): Promise<MeasuredShard> {
  const { root, startup, shard } = input;
  let running: Promise<ShardRun> | undefined;
  const runOnce = (timeTask?: TimeTask): Promise<ShardRun> => running ??= input.runTasks(timeTask);
  let modules: ShardMeasurementModules;
  try {
    modules = await (input.load ?? loadShardMeasurementModules)();
  } catch {
    writeGardenerDiagnostic("GARDENER_MEASURE_FAILED");
    return { ran: await runOnce(), placeEvidence: async () => undefined };
  }
  const [{ withMachineSession }, { placeShardEvidence }] = modules;
  const directory = join(root, startup.directory);
  const stateRoot = join(directory, MACHINE_STATE_FOLDER);
  let opening: RecordedOpening | undefined;
  const tasks: { name: string; file: PersistedLedgerFile }[] = [];
  try {
    await withMachineSession({
      root, directory, stateRoot, date: startup.run_id.slice(0, 10), run: startup.run,
      // A listener that stops early must not leave a task running on unobserved.
      awaitRequestSettlement: true,
      execution: {
        run_id: startup.run_id, attempt: startup.run.attempt, pipeline_name: CONTROL_PIPELINE, shard,
        git_sha: startup.revision, job: SHARD_JOB,
      },
      use: async session => {
        try {
          // Only an abort ends a capture, so a hung probe would hold the shard until its owner's wait ran out.
          const { supervision } = await loadHonoSettings(root, "machine");
          opening = await session.captureOpening(SHARD_JOB, AbortSignal.timeout(supervision.readiness_timeout_ms));
        } catch {
          writeGardenerDiagnostic("GARDENER_FINGERPRINT_FAILED");
        }
        // What the run throws is thrown to the caller below, from the same run, once the listener has stopped.
        await runOnce(timeEachTask(session, opening?.hostUnitId ?? null, tasks)).catch(() => undefined);
      },
    });
  } catch {
    writeGardenerDiagnostic("GARDENER_MEASURE_FAILED");
  }
  const ran = await runOnce();
  const run = { run_id: startup.run_id, attempt: startup.run.attempt, revision: startup.revision };
  return { ran, placeEvidence: () => placeShardEvidence({ root, stateRoot, run, shard, opening, tasks }) };
}
