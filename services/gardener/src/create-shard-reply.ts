/** Which reply says how one shard ended, from what its tasks, its landing or the exception that stopped it left? */
import { GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { RunGardenerShardResultSchema } from "./declare-run-gardener-shard";
import type { RunGardenerShardResult, ShardCheckReport } from "./declare-run-gardener-shard";
import type { FinishedTask, RefusedShardRun } from "./declare-shard-run";
import type { ShardEnding } from "./land-shard-commit";
import { nameErrorCause } from "./name-error-cause";
import { summarizeFinishedTask } from "./summarize-finished-task";

/** What every reply of one shard says, whatever ended it: which shard it is and the limits the Gardener config set it. */
export type ShardFacts = Readonly<{
  shard: number;
  // The tasks the shard was to run, in the order they run.
  tasks: readonly string[];
  // `attempts` of the config.
  pushTries: number;
  maxDownloadedMb: number;
}>;

/** What the shard's tasks did before it ended. */
export type ShardWorkDone = Readonly<{
  finished: readonly FinishedTask[];
  downloadedBytes: number | null;
  overBudget: boolean;
  // The record the shard filed, or null when it filed none.
  record: string | null;
}>;

const NO_WORK: ShardWorkDone = { finished: [], downloadedBytes: null, overBudget: false, record: null };
const NOTHING_LANDED = { landing: null, commit: null, push_try: null, stale_paths: [], stale_count: 0 } as const;
const NO_EXCEPTION = { error: null, where: null } as const;

type EndedFields = "landing" | "commit" | "push_try" | "stale_count" | "stopped_because" | "check" | "error" | "where";
// How the shard ended, in the reply's own words. The list of stale paths is read-only here because the landing hands one back.
type Ended = Readonly<Pick<RunGardenerShardResult, EndedFields>> & Readonly<{ stale_paths: readonly string[] }>;

// Every reply is built here and read back through its own contract, so a shard that says what no shard can mean fails
// where it is made and not where the owner reads it.
function createReply(facts: ShardFacts, work: ShardWorkDone, ended: Ended): RunGardenerShardResult {
  return RunGardenerShardResultSchema.parse({
    version: GARDENER_SCHEMA_VERSION, status: "ran", shard: facts.shard, tasks: [...facts.tasks], ...ended, push_tries: facts.pushTries,
    record: work.record, downloaded_bytes: work.downloadedBytes, over_budget: work.overBudget, max_downloaded_mb: facts.maxDownloadedMb,
    finished: work.finished.map(summarizeFinishedTask),
  });
}

/** The shard's commit came to rest on main, or a check refused it at landing: the ending says which. */
export function createReplyAfterLanding(facts: ShardFacts, work: ShardWorkDone, ending: ShardEnding): RunGardenerShardResult {
  return createReply(facts, work, { ...ending, ...NO_EXCEPTION });
}

/** A check refused the shard before it landed anything: after its tasks ran, or before the first of them. */
export function createReplyAfterRefusal(facts: ShardFacts, run: Pick<RefusedShardRun, "check" | "finished" | "downloaded_bytes" | "over_budget">): RunGardenerShardResult {
  const work = { finished: run.finished, downloadedBytes: run.downloaded_bytes, overBudget: run.over_budget, record: null };
  const check: ShardCheckReport = run.check;
  return createReply(facts, work, { ...NOTHING_LANDED, stopped_because: "check-refused", check, ...NO_EXCEPTION });
}

/** A check refused the shard before any task ran. */
export function createReplyBeforeAnyTask(facts: ShardFacts, check: ShardCheckReport): RunGardenerShardResult {
  return createReply(facts, NO_WORK, { ...NOTHING_LANDED, stopped_because: "check-refused", check, ...NO_EXCEPTION });
}

/** An exception stopped the shard, named by its type and the place in this code that raised it, never by what it said. */
export function createReplyAfterThrow(
  facts: ShardFacts, stop: "listing-failed" | "crashed", thrown: unknown, work: ShardWorkDone = NO_WORK,
): RunGardenerShardResult {
  const { error, where } = nameErrorCause(thrown);
  return createReply(facts, work, { ...NOTHING_LANDED, stopped_because: stop, check: null, error, where });
}
