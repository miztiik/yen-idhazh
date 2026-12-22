/** Which plan command, revision, run identity and measurement does the runner's environment give the plan job? */
import { AccountingDaySchema, CommitShaSchema, RunIdSchema } from "@idhazh/common-contracts";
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
  // The control run id the plan is measured under, or null when it is not measured.
  readonly control: { readonly run_id: string } | null;
  // True on GitHub Actions when the machine runtime was not prepared: the one case the owner says the plan is unmeasured.
  readonly unprepared: boolean;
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

// The control run id is the workflow's `<UTC day>-<run id>`: a real day, and this run's own id after it.
function readControlRunId(text: string, runId: string): string {
  const id = RunIdSchema.parse(text);
  AccountingDaySchema.parse(id.slice(0, 10));
  if (!id.endsWith(`-${runId}`)) throw new Error("The control run id is not this run's");
  return id;
}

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
    const eventText = eventName === MANUAL_DISPATCH_EVENT ? await readEventFile(env.GITHUB_EVENT_PATH, maxEventBytes) : undefined;
    const run_id = ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID ?? "local");
    const ready = env.IDHAZH_MACHINE_APIS_READY === "true";
    const named = env.RUN_ID;
    return {
      command: PlanGardenerShardsRequestSchema.parse({ dispatch: readGardenerDispatch(eventName, eventText) }),
      revision: CommitShaSchema.parse(env.GITHUB_SHA),
      run_id,
      attempt: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().positive()).parse(env.GITHUB_RUN_ATTEMPT ?? "1"),
      control: ready && named !== undefined && named !== "" ? { run_id: readControlRunId(named, run_id) } : null,
      unprepared: !ready && env.GITHUB_ACTIONS === "true",
    };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
