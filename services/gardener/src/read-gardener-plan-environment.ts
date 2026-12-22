/** Which plan command, revision and run identity does the runner's environment give the plan job? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { GardenerTaskError } from "./capture-gardener-failure";
import { PlanGardenerShardsRequestSchema } from "./declare-plan-gardener-shards";
import type { PlanGardenerShardsRequest } from "./declare-plan-gardener-shards";
import { MANUAL_DISPATCH_EVENT, readGardenerDispatch } from "./read-gardener-dispatch";

export type GardenerPlanEnvironment = {
  readonly command: PlanGardenerShardsRequest;
  readonly revision: string;
  readonly run_id: string;
  readonly attempt: number;
};

// Only a manual dispatch carries a selection, so the file is read for that and for nothing else. The bound is
// one byte past the limit, so a file over it is seen to be over without being read whole.
async function readEventFile(path: string | undefined, maxBytes: number): Promise<string | undefined> {
  if (path === undefined) return undefined;
  try {
    const bytes = await Bun.file(path).slice(0, maxBytes + 1).bytes();
    return bytes.byteLength > maxBytes ? undefined : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Read the runner's variables and, for a manual dispatch, its event file, once. A local run has no run identity
 * and takes `local` and attempt 1; the revision is always required. Anything wrong is INPUT, with the reason
 * left out so no variable's text reaches a log.
 */
export async function readGardenerPlanEnvironment(
  env: Readonly<Record<string, string | undefined>>, maxEventBytes: number,
): Promise<GardenerPlanEnvironment> {
  try {
    const eventName = env.GITHUB_EVENT_NAME;
    const eventText = eventName === MANUAL_DISPATCH_EVENT ? await readEventFile(env.GITHUB_EVENT_PATH, maxEventBytes) : undefined;
    return {
      command: PlanGardenerShardsRequestSchema.parse({ dispatch: readGardenerDispatch(eventName, eventText) }),
      revision: CommitShaSchema.parse(env.GITHUB_SHA),
      run_id: ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID ?? "local"),
      attempt: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().positive()).parse(env.GITHUB_RUN_ATTEMPT ?? "1"),
    };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
