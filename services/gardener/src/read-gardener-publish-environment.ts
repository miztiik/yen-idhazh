/** Which publish command, revision, run identity and measurement does the runner's environment give the append job? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { GardenerTaskError } from "./capture-gardener-failure";
import { isAttemptOfRun } from "./check-attempt-of-run";
import { PublishGardenerFingerprintsRequestSchema } from "./declare-publish-gardener-fingerprints";
import type { PublishGardenerFingerprintsRequest } from "./declare-publish-gardener-fingerprints";
import { APPEND_JOB, UPLOADING_JOBS } from "./name-control-evidence";
import type { UploadingJob } from "./name-control-evidence";
import { readGardenerWakeRunId } from "./read-gardener-wake-run-id";

export type GardenerPublishEnvironment = {
  readonly command: PublishGardenerFingerprintsRequest;
  readonly revision: string;
  readonly run_id: string;
  readonly attempt: number;
  // The control run id the evidence of the run is named by: the workflow's, or the one the workflow would have minted.
  readonly control_run_id: string;
  // True when the runner prepared the machine runtime, so the append can be timed.
  readonly measure: boolean;
  // The jobs that were given no attempt, because they uploaded no evidence: the owner says so, as the Python appender did.
  readonly unsupplied: readonly UploadingJob[];
  // True on GitHub Actions when the machine runtime was not prepared: the one case the owner says the append is untimed.
  readonly unprepared: boolean;
  // True on an Actions runner, which is where a workflow command on stderr is read.
  readonly actions: boolean;
};

const AttemptTextSchema = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().positive());

// An empty variable is a job that uploaded nothing, and the attempt it names is one its run can have made.
function readProducingAttempt(text: string | undefined, runAttempt: number): number | null {
  if (text === undefined || text === "") return null;
  const attempt = AttemptTextSchema.parse(text);
  if (!isAttemptOfRun(attempt, runAttempt)) throw new Error("A producing attempt is outside the workflow run");
  return attempt;
}

/**
 * Read the runner's variables once. The job must be the append job, and the revision is always required. The control
 * run id is `RUN_ID`, or the `<UTC day>-<run id>` the workflow mints when no earlier job gave one; either way it is a
 * real day followed by this run's own id. `PLAN_ATTEMPT` and `HISTORY_ATTEMPT` are empty for a job that uploaded
 * nothing, and an attempt that run can have made otherwise. Anything wrong is INPUT, with the reason left out so no
 * variable's text reaches a log. `today` is the one clock read of the run.
 */
export function readGardenerPublishEnvironment(
  env: Readonly<Record<string, string | undefined>>, today: string,
): GardenerPublishEnvironment {
  try {
    if (env.GITHUB_JOB !== APPEND_JOB) throw new Error("The control evidence is not for this workflow job");
    const run_id = ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID);
    const attempt = AttemptTextSchema.parse(env.GITHUB_RUN_ATTEMPT ?? "1");
    const ready = env.IDHAZH_MACHINE_APIS_READY === "true";
    const named = env.RUN_ID;
    const command = PublishGardenerFingerprintsRequestSchema.parse({
      plan_attempt: readProducingAttempt(env.PLAN_ATTEMPT, attempt),
      history_attempt: readProducingAttempt(env.HISTORY_ATTEMPT, attempt),
    });
    return {
      command,
      revision: CommitShaSchema.parse(env.GITHUB_SHA),
      run_id,
      attempt,
      control_run_id: readGardenerWakeRunId(named === undefined || named === "" ? `${today}-${run_id}` : named, run_id),
      measure: ready,
      unsupplied: UPLOADING_JOBS.filter(job => command[`${job}_attempt`] === null),
      unprepared: !ready && env.GITHUB_ACTIONS === "true",
      actions: env.GITHUB_ACTIONS === "true",
    };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
