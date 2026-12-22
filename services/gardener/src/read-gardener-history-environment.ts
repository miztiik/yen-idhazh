/** What does the runner's environment tell the history job's owners? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { GardenerTaskError } from "./capture-gardener-failure";
import { readGardenerControlRun } from "./read-gardener-control-run";
import type { GardenerControlRun } from "./read-gardener-control-run";
import { readRunAttempt } from "./read-run-attempt";

// The manual force input as a workflow passes it, empty on a schedule. Anything else is refused, not read as no.
const ForceSchema = z.enum(["", "true", "false"]);

export type GardenerHistoryCheckEnvironment = {
  readonly revision: string;
  readonly run_id: string;
  readonly attempt: number;
  readonly force: boolean;
} & GardenerControlRun;

/**
 * Read the runner's variables once, for the due check. A local run has no run identity and takes `local` and attempt 1;
 * the revision is always required. The check writes nothing, so any job may run it, a person's machine included.
 * Anything wrong is INPUT, with the reason left out so no variable's text reaches a log.
 */
export function readGardenerHistoryCheckEnvironment(env: Readonly<Record<string, string | undefined>>): GardenerHistoryCheckEnvironment {
  try {
    const run_id = ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID ?? "local");
    return {
      revision: CommitShaSchema.parse(env.GITHUB_SHA),
      run_id,
      attempt: readRunAttempt(env.GITHUB_RUN_ATTEMPT),
      force: ForceSchema.parse(env.FORCE ?? "") === "true",
      ...readGardenerControlRun(env, run_id),
    };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
