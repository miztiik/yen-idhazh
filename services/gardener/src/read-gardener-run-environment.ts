/** Which shard command, revision, wake, run identity and measurement does the runner's environment give the shard job? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { GardenerTaskError } from "./capture-gardener-failure";
import { RunGardenerShardRequestSchema } from "./declare-run-gardener-shard";
import type { RunGardenerShardRequest } from "./declare-run-gardener-shard";
import { SHARD_JOB } from "./declare-shard-run";
import { readGardenerControlRun } from "./read-gardener-control-run";
import { MANUAL_DISPATCH_EVENT, readGardenerDispatch } from "./read-gardener-dispatch";
import { readGardenerEventFile } from "./read-gardener-event-file";
import { readGardenerWakeRunId } from "./read-gardener-wake-run-id";
import { readRunAttempt } from "./read-run-attempt";

export type GardenerRunEnvironment = {
  // The shard to run and the dispatch the plan job planned under: the command the route takes.
  readonly command: RunGardenerShardRequest;
  readonly revision: string;
  // The wake's id, `<UTC day>-<workflow run id>`, which the plan job minted and every record of the wake names.
  readonly run_id: string;
  // The workflow's own run id, which the server's evidence names.
  readonly workflow_run_id: string;
  readonly attempt: number;
  // True on GitHub Actions, where the runner reads workflow commands from a step's output.
  readonly annotate: boolean;
  // The file the runner shows as this job's summary page, or null when it names none.
  readonly summary_path: string | null;
  // True when the machine runtime is ready, so the shard is measured.
  readonly measure: boolean;
  // True on GitHub Actions when the machine runtime was not prepared: the one case the owner says the shard is unmeasured.
  readonly unprepared: boolean;
};

const ShardNumberSchema = z.string().regex(/^(?:0|[1-9][0-9]*)$/).transform(Number).pipe(z.int().min(0).max(Number.MAX_SAFE_INTEGER));

/**
 * Read the runner's variables and, for a manual dispatch, its event file, once. Every identity is required: the shard
 * is a plain whole number, the wake's id is the one the plan job minted for this run, the revision is a commit, and
 * the job is the shard job and no other. A manual dispatch's selection is read from its event file, within the
 * service's bound. Anything wrong is INPUT, with the reason left out so no variable's text reaches a log.
 */
export async function readGardenerRunEnvironment(
  env: Readonly<Record<string, string | undefined>>, maxEventBytes: number,
): Promise<GardenerRunEnvironment> {
  try {
    if (env.GITHUB_JOB !== SHARD_JOB) throw new Error("This is not the shard job");
    const eventName = env.GITHUB_EVENT_NAME;
    const eventText = eventName === MANUAL_DISPATCH_EVENT ? await readGardenerEventFile(env.GITHUB_EVENT_PATH, maxEventBytes) : undefined;
    const workflow_run_id = ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID);
    const summary = env.GITHUB_STEP_SUMMARY;
    const { control, unprepared } = readGardenerControlRun(env, workflow_run_id);
    return {
      command: RunGardenerShardRequestSchema.parse({ shard: ShardNumberSchema.parse(env.SHARD), dispatch: readGardenerDispatch(eventName, eventText) }),
      revision: CommitShaSchema.parse(env.GITHUB_SHA),
      run_id: readGardenerWakeRunId(z.string().parse(env.RUN_ID), workflow_run_id),
      workflow_run_id,
      attempt: readRunAttempt(env.GITHUB_RUN_ATTEMPT),
      annotate: env.GITHUB_ACTIONS === "true",
      summary_path: summary === undefined || summary === "" ? null : summary,
      measure: control !== null,
      unprepared,
    };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
