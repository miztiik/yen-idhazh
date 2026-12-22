/** How does one control task run measured when it can be, and keep its evidence, without changing what it answers? */
import { join } from "node:path";
import { writeGardenerDiagnostic } from "./declare-gardener-diagnostics";
import type { ControlJob, ControlOperation } from "./name-control-evidence";
import type { GardenerStartup } from "./read-gardener-startup";

// Where, under the role's private folder, the machine listener keeps its own state and the bundle a job uploads.
// Places in the repository's layout, which a workflow that uploads the bundle names too, not tunables.
export const MACHINE_STATE_FOLDER = "machine-state";
export const CONTROL_BUNDLE_FOLDER = "control";

type MeasurementModules = readonly [
  typeof import("./measure-control-task"), typeof import("./retain-control-evidence"), typeof import("./read-control-evidence"),
];

/**
 * The modules that need the machine packages. They load only when a plan is measured, so a plan whose runner could not
 * install those packages still plans, unmeasured. A caller can supply its own loader to say what a runner without
 * them does.
 */
export function loadMeasurementModules(): Promise<MeasurementModules> {
  return Promise.all([import("./measure-control-task"), import("./retain-control-evidence"), import("./read-control-evidence")]);
}

/**
 * Run `work` once, measured when the machine packages and listener allow, and return what it returns or throw what it
 * throws. Whatever fails while measuring or keeping the evidence is a closed warning on the child's stderr and never
 * changes the answer, so a plan the runner cannot measure is the same plan, unmeasured.
 */
export async function runMeasuredControlTask<T>(input: {
  root: string;
  startup: Pick<GardenerStartup, "directory" | "revision" | "run">;
  control: { readonly run_id: string };
  job: ControlJob;
  operation: ControlOperation;
  signal: AbortSignal;
  work: (signal: AbortSignal) => Promise<T>;
  /** Where the evidence is kept, absolute: a bundle two roles share. Left out, it is `control/` in the role's private folder. */
  bundleRoot?: string;
  /** This runner's opening is an earlier operation's, kept in the bundle: the reading links to it instead of capturing one. */
  linkKeptOpening?: boolean;
  load?: () => Promise<MeasurementModules>;
}): Promise<T> {
  const { root, startup, signal } = input;
  let modules: MeasurementModules;
  try {
    modules = await (input.load ?? loadMeasurementModules)();
  } catch {
    writeGardenerDiagnostic("GARDENER_CONTROL_MEASURE_FAILED");
    return input.work(signal);
  }
  const [{ measureControlTask }, { retainControlEvidence }, { loadControlRegistry }] = modules;
  const directory = join(root, startup.directory);
  const bundleRoot = input.bundleRoot ?? join(directory, CONTROL_BUNDLE_FOLDER);
  const measured = await measureControlTask({
    root, directory, stateRoot: join(directory, MACHINE_STATE_FOLDER), run: startup.run, control: input.control,
    revision: startup.revision, job: input.job, operation: input.operation, signal, work: input.work,
    ...(input.linkKeptOpening === true ? { linkFrom: bundleRoot } : {}),
  });
  const { evidence } = measured;
  // A measurement that did not finish says so once; an opening it had filed is still kept.
  if (evidence === undefined || !evidence.readingRecorded) writeGardenerDiagnostic("GARDENER_CONTROL_MEASURE_FAILED");
  if (evidence !== undefined) {
    if (evidence.fingerprint === "failed") writeGardenerDiagnostic("GARDENER_CONTROL_FINGERPRINT_FAILED");
    if (evidence.profileFailed) writeGardenerDiagnostic("GARDENER_CONTROL_PROFILE_FAILED");
    try {
      await retainControlEvidence({
        stateRoot: join(directory, MACHINE_STATE_FOLDER), bundleRoot,
        registry: await loadControlRegistry(join(root, "config")),
        opening: evidence.opening, task: evidence.task, files: evidence.files, hostUnitId: evidence.hostUnitId,
      });
    } catch {
      writeGardenerDiagnostic("GARDENER_CONTROL_RETAIN_FAILED");
    }
  }
  if ("error" in measured.outcome) throw measured.outcome.error;
  return measured.outcome.value;
}
