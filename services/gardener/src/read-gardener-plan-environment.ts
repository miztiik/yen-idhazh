/** Which plan command, revision, run identity and measurement does the runner's environment give the plan job? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { GardenerTaskError } from "./capture-gardener-failure";
import { PlanGardenerShardsRequestSchema } from "./declare-plan-gardener-shards";
import type { PlanGardenerShardsRequest } from "./declare-plan-gardener-shards";
import { readGardenerControlRun } from "./read-gardener-control-run";
import type { GardenerControlRun } from "./read-gardener-control-run";
import { readGardenerEventFile } from "./read-gardener-event-file";
import { MANUAL_DISPATCH_EVENT, readGardenerDispatch } from "./read-gardener-dispatch";
import { readRunAttempt } from "./read-run-attempt";

export type GardenerPlanEnvironment = {
  readonly command: PlanGardenerShardsRequest;
  readonly revision: string;
  readonly run_id: string;
  readonly attempt: number;
} & GardenerControlRun;

/**
 * Read the runner's variables and, for a manual dispatch, its event file, once. A local run has no run identity
 * and takes `local` and attempt 1; the revision is always required. The plan is measured only when the machine
 * runtime is ready and `RUN_ID` names the control run; a `RUN_ID` that does not is refused. Anything wrong is INPUT,
 * with the reason left out so no variable's text reaches a log.
 */
export async function readGardenerPlanEnvironment(
  env: Readonly<Record<string, string | undefined>>, maxEventBytes: number,
): Promise<GardenerPlanEnvironment> {
  try {
    const eventName = env.GITHUB_EVENT_NAME;
    const eventText = eventName === MANUAL_DISPATCH_EVENT ? await readGardenerEventFile(env.GITHUB_EVENT_PATH, maxEventBytes) : undefined;
    const run_id = ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID ?? "local");
    return {
      command: PlanGardenerShardsRequestSchema.parse({ dispatch: readGardenerDispatch(eventName, eventText) }),
      revision: CommitShaSchema.parse(env.GITHUB_SHA),
      run_id,
      attempt: readRunAttempt(env.GITHUB_RUN_ATTEMPT),
      ...readGardenerControlRun(env, run_id),
    };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
