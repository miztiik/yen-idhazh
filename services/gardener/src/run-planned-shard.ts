/** Which reply does one planned shard come to: its commit listed, its tasks run, its record filed and its changes landed? */
import { createChildContext } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { bindShardTasks } from "./bind-shard-tasks";
import { createReplyAfterLanding, createReplyAfterRefusal, createReplyAfterThrow, createReplyBeforeAnyTask } from "./create-shard-reply";
import type { ShardFacts, ShardWorkDone } from "./create-shard-reply";
import { createShardTaskTable } from "./create-shard-task-table";
import type { ShardTaskEnvironment } from "./create-shard-task-table";
import { createConfigRefusal, createGardenerRefusal } from "./declare-gardener-protocol";
import type { GardenerRefusal } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import type { GardenerTaskTables } from "./declare-gardener-tasks";
import { refuseLanding } from "./declare-landing-checks";
import type { RunGardenerShardResult } from "./declare-run-gardener-shard";
import type { ShardClock, ShardRun } from "./declare-shard-run";
import { TaskInputError } from "./declare-task-errors";
import { landShardCommit, projectLanding } from "./land-shard-commit";
import { measureShardTasks } from "./measure-shard-tasks";
import type { PlacedEvidence } from "./place-shard-evidence";
import type { ShardListing } from "./read-shard-listing";
import { readShardListing } from "./read-shard-listing";
import { BYTES_PER_MEGABYTE } from "./read-download-budget";
import type { GardenerDeclarations } from "./read-gardener-declarations";
import type { RunTasksStartup } from "./read-gardener-startup";
import { createGhRunner } from "./read-gh-response";
import { createGhTreeReader } from "./read-github-tree";
import type { LandingAuthority } from "./read-landing-authority";
import { createGitRunner } from "./run-git";
import type { GitResult } from "./run-git";
import { runShardTasks } from "./run-shard-tasks";
import type { TimeTask } from "./run-shard-tasks";
import type { TreeReader } from "./size-listed-files";

/** What the process that runs a shard hands it besides the shard's own plan: its environment and, for a test, the doubles of its edges. */
export type ShardProcess = Readonly<{
  // The environment the tasks and `gh` read the token and the repository from.
  env: Readonly<Record<string, string | undefined>>;
  // The tasks that serve declarations: the shipped ones, with the collection tasks built for this run, unless a test hands in its own.
  tables?: (environment: ShardTaskEnvironment) => GardenerTaskTables;
  // GitHub's tree metadata: the repository's own, read through `gh`, unless a test hands in the origin's.
  trees?: TreeReader;
  // Where the lines of the tasks' events go: the process's standard error unless a test keeps them.
  writeEvent?: (line: string) => void;
  clock?: ShardClock;
}>;

export type PlannedShard = Readonly<{
  root: string;
  startup: RunTasksStartup;
  facts: ShardFacts;
  declarations: GardenerDeclarations;
  catalog: LedgerCatalog;
  authority: LandingAuthority;
  signal: AbortSignal;
  process: ShardProcess;
}>;

// The refusal a shard that was told to stop gives, whichever step it was in when the signal reached it.
const cancelled = (): GardenerRefusal => createGardenerRefusal("CANCELLED");

/**
 * Run the tasks of one planned shard and land what they did. Every ending after the plan is a reply with the tasks that
 * ran named in it: a listing that failed, a check that refused the shard, a crash, and each of the five words for how
 * the commit came to rest. Only a stop the owner asked for, or a config that is no longer what the plan read, is a
 * refusal. Nothing is landed once the signal has aborted, and nothing interrupts a landing that has begun: a push that
 * is cut off halfway cannot say whether it arrived.
 */
export async function runPlannedShard(shard: PlannedShard): Promise<RunGardenerShardResult | GardenerRefusal> {
  const { root, startup, facts, declarations, catalog, authority, signal } = shard;
  const { env } = shard.process;
  const names = facts.tasks;
  const githubTimeoutMs = declarations.config.github_request_timeout_seconds * 1000;

  // The checkout is at the commit the workflow ran on, or nothing it lists or deletes means what the record says.
  if (signal.aborted) return cancelled();
  let head: GitResult;
  try {
    head = await createGitRunner(root, { signal })(["rev-parse", "--verify", "--quiet", "HEAD"]);
  } catch (error) {
    return signal.aborted ? cancelled() : createReplyAfterThrow(facts, "crashed", error);
  }
  // A command the signal killed answers with a failure that says nothing about the commit.
  if (signal.aborted) return cancelled();
  if (head.code !== 0 || head.stdout.trim() !== startup.revision) return createReplyBeforeAnyTask(facts, refuseLanding("not-on-revision"));

  let listed: ShardListing;
  try {
    listed = await readShardListing({
      root, names, declarations, catalog, today: startup.today, signal, budgetBytes: declarations.config.max_downloaded_mb * BYTES_PER_MEGABYTE,
      trees: shard.process.trees ?? createGhTreeReader({ run: createGhRunner({ timeoutMs: githubTimeoutMs, signal, env }), env }),
    });
  } catch (error) {
    return signal.aborted ? cancelled() : createReplyAfterThrow(facts, "listing-failed", error);
  }

  const tables = (shard.process.tables ?? createShardTaskTable)({ catalog, env, githubTimeoutMs, signal });
  const runTasks = (timeTask?: TimeTask): Promise<ShardRun> => runShardTasks({
    names, repoRoot: root, declarations,
    identity: { run_id: startup.run_id, attempt: startup.run.attempt, shard: facts.shard, revision: startup.revision, today: startup.today },
    events: { context: createChildContext(startup.run.context), ...(shard.process.writeEvent === undefined ? {} : { write: shard.process.writeEvent }) },
    committed: listed.committed, periodRange: null, tables, listing: listed.listing,
    // A scheduled wake's shard runs under the config's `max_shard_minutes`: its tasks are told how much is left. Only a
    // person's own command runs with no budget.
    timeBudget: "config",
    ...(shard.process.clock === undefined ? {} : { clock: shard.process.clock }),
    ...(timeTask === undefined ? {} : { timeTask }),
  });
  let ran: ShardRun;
  // Set when the shard is measured: it puts the evidence into the checkout, for the commit to hold.
  let placeEvidence: () => Promise<PlacedEvidence | undefined> = async () => undefined;
  try {
    if (startup.measure) ({ ran, placeEvidence } = await measureShardTasks({ root, startup, shard: facts.shard, runTasks }));
    else ran = await runTasks();
  } catch (error) {
    if (signal.aborted) return cancelled();
    // A config that broke between the plan and the first task is refused as the plan would have refused it; any other
    // exception is a crash, and says its type and place.
    return error instanceof GardenerDeclarationRefusal ? createConfigRefusal({ file: error.file, rule: error.rule }) : createReplyAfterThrow(facts, "crashed", error);
  }
  if (ran.check !== null) return createReplyAfterRefusal(facts, ran);
  if (signal.aborted) return cancelled();

  const work: ShardWorkDone = { finished: ran.finished, downloadedBytes: ran.downloaded_bytes, overBudget: ran.over_budget, record: ran.record };
  try {
    const binding = bindShardTasks(names, declarations, tables, catalog);
    if ("refusal" in binding) throw new TaskInputError("the tasks a shard ran no longer bind");
    const evidence = await placeEvidence();
    try {
      if (signal.aborted) return cancelled();
      const landed = await landShardCommit({
        root, revision: startup.revision, today: startup.today,
        tasks: binding.bound.map(held => ({ name: held.name, policy: held.policy, ownedLedgers: held.task.ownedLedgers })),
        catalog, record: ran.record, written: [ran.record, ...ran.written, ...ran.appended], deleted: ran.deleted, listed: listed.listing.listed(), authority,
        ...(evidence === undefined ? {} : { evidence: { day: evidence.day, paths: evidence.paths } }),
      });
      return createReplyAfterLanding(facts, work, projectLanding(landed));
    } finally {
      await evidence?.remove();
    }
  } catch (error) {
    return createReplyAfterThrow(facts, "crashed", error, work);
  }
}
