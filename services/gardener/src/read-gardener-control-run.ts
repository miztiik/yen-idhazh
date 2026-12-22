/** Is a job measured, under which control run, and what warns an operator when it cannot be? */
import { readGardenerWakeRunId } from "./read-gardener-wake-run-id";

// What an Actions runner shows as a warning when its machine runtime was not prepared. An owner writes it to stderr:
// stdout is its step's outputs file.
export const UNPREPARED_WARNING = "::warning title=Task Performance::Machine API runtime was not prepared";

export type GardenerControlRun = {
  // The control run id the job is measured under, or null when it is not measured.
  readonly control: { readonly run_id: string } | null;
  // True on GitHub Actions when the machine runtime was not prepared: the one case the owner says the job is unmeasured.
  readonly unprepared: boolean;
};

/**
 * A job is measured only when the machine runtime is ready and `RUN_ID` names the control run. A `RUN_ID` that names
 * anything but this run's wake is refused, with no text of what was read.
 */
export function readGardenerControlRun(env: Readonly<Record<string, string | undefined>>, runId: string): GardenerControlRun {
  const ready = env.IDHAZH_MACHINE_APIS_READY === "true";
  const named = env.RUN_ID;
  return {
    control: ready && named !== undefined && named !== "" ? { run_id: readGardenerWakeRunId(named, runId) } : null,
    unprepared: !ready && env.GITHUB_ACTIONS === "true",
  };
}
