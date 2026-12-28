/** Who does a file rebuilt by a hand prune say wrote it? */
import { CommitShaSchema, RunIdSchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { OperatorUsageRefusal } from "./declare-operator-command";
import { utcDayOf } from "./name-utc-periods";

// The job that files rows again rather than recording new ones, and the producer each rebuilt file names. Format words.
const JOB = "migrate";
const PRODUCER = "telemetry.prune";

/**
 * A live pass needs both, because a rebuilt file is committed and its footer is how a later reader traces it to the run
 * and the code that wrote it. A dry run writes nothing, so it builds under what it is told and a stand-in for the rest,
 * and its byte counts then differ from a live pass's by the few bytes the two identities differ by.
 */
export function identifyPruneWriter(dryRun: boolean, runId: string | undefined, commit: string | undefined): WriterIdentity {
  if (!dryRun && (runId === undefined || commit === undefined)) {
    throw new OperatorUsageRefusal(
      "--no-dry-run rewrites the files that hold the days, and each rewritten file names the run and the commit that "
      + "wrote it: pass --run-id YYYY-MM-DD-N and --commit with the full sha the checkout is at",
    );
  }
  const run = runId ?? `${utcDayOf(new Date())}-0`;
  const sha = commit ?? "0".repeat(40);
  if (!RunIdSchema.safeParse(run).success) throw new OperatorUsageRefusal(`--run-id takes YYYY-MM-DD-N, not '${run}'`);
  if (!CommitShaSchema.safeParse(sha).success) {
    throw new OperatorUsageRefusal(`--commit takes the full forty-character sha, not '${sha}'`);
  }
  return { run_id: run, attempt: 1, job: JOB, shard: 0, producer: PRODUCER, git_sha: sha, pipeline_name: null, task_name: null };
}
