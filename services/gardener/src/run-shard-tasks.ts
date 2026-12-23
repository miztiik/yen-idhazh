/** How does one shard run its tasks, hold each to what it owns and file the shard's one record, short of landing any of it? */
import { join } from "node:path";
import { createChildContext } from "@idhazh/common-contracts";
import { bindShardTasks } from "./bind-shard-tasks";
import type { BoundTask } from "./bind-shard-tasks";
import { checkRecordFiled, checkTaskWrites } from "./check-shard-ownership";
import { pathsForTask, scheduledRange } from "./choose-period-inputs";
import { createShardOverDownloadBudgetData } from "./create-shard-over-download-budget-data";
import { createShardTimeLeft } from "./create-shard-time-left";
import { createTaskFinishedData } from "./create-task-finished-data";
import { createTaskPlannedData } from "./create-task-planned-data";
import { decideTaskFolders } from "./decide-task-folders";
import { GARDENER_LEDGER, declareGardenerRecord } from "./declare-gardener-record";
import { GARDENER_TASKS } from "./declare-gardener-tasks";
import type { GardenerTaskTables } from "./declare-gardener-tasks";
import { SHARD_JOB, SYSTEM_CLOCK, ShardIdentitySchema } from "./declare-shard-run";
import type { FinishedTask, ShardClock, ShardIdentity, ShardRun } from "./declare-shard-run";
import type { TaskContext } from "./declare-task-context";
import { TaskInputError } from "./declare-task-errors";
import { FileListing } from "./list-task-files";
import type { GardenerDeclarations } from "./read-gardener-declarations";
import { readDownloadBudget } from "./read-download-budget";
import { readLedgerCatalog } from "./read-ledger-catalog";
import { readLedgerDoor } from "./read-ledger-door";
import { recordGardenerShard } from "./record-gardener-shard";
import { rowOfPass } from "./row-of-pass";
import { runOneTask } from "./run-one-task";
import type { RanTask } from "./run-one-task";
import { createGardenerEventEmitter } from "./write-gardener-event";
import type { GardenerEventOutput } from "./write-gardener-event";

// The folder of committed config under the checkout: the repository's layout, which the config cannot name itself.
const CONFIG_FOLDER = "config";

export type RunShardTasksInput = Readonly<{
  // The tasks of this shard in the order they run, already resolved by whoever knows the plan or a person's
  // request. This takes names and never chooses them, so matrix text can never select the code that runs.
  names: readonly string[];
  // The checkout the tasks work in. Its `config/` holds the ledger registry and the app config the record's door
  // is read from, and the folders the tasks own are relative to it.
  repoRoot: string;
  // The Gardener's config and the declarations a wake reads, read by the caller from the same checkout.
  declarations: GardenerDeclarations;
  identity: ShardIdentity;
  // The run's context, of which each task takes a child, and where the lines of the events go.
  events: GardenerEventOutput;
  // Every folder a declaration names that the commit holds, or null when nobody could read the commit: the
  // checkout is then taken as it stands.
  committed: ReadonlySet<string> | null;
  // The inclusive range of periods a person named for this run, which runs one task; null on a scheduled wake.
  periodRange: readonly [string, string] | null;
  // The tasks that serve declarations. A test hands in tasks of its own, and a command that reports the
  // declarations nothing serves yet hands in the tasks that exist.
  tables?: GardenerTaskTables;
  // The files under every folder the tasks own or read, when the caller built one from the commit. Without one,
  // the listing is read off the disk for the periods each task names, and it downloads nothing.
  listing?: FileListing;
  clock?: ShardClock;
  // How long the shard may run. `config` holds it to the declarations' `max_shard_minutes`, as a scheduled wake is;
  // `none` is a person's own command, whose tasks see no time limit. Left out, it is `config`.
  timeBudget?: "config" | "none";
  // How each task is timed while it runs. Left out, the tasks run untimed.
  timeTask?: TimeTask;
}>;

/** Time one task: run it through `run`, which runs it once, and hand back exactly what it came to, however timing goes. */
export type TimeTask = (name: string, run: () => Promise<RanTask>) => Promise<RanTask>;

type DoneTask = Readonly<{ held: BoundTask; context: TaskContext; ran: RanTask }>;

// A UTC instant to the second, which is the one shape the instants of a record take.
const instantOf = (milliseconds: number): string => new Date(milliseconds).toISOString().replace(/\.\d{3}Z$/, "Z");
const sorted = (paths: Iterable<string>): string[] => [...new Set(paths)].sort();

// What a task changed in the tree, and so lands. A dry run's writes and deletions are only reported, so they land
// nowhere; a report lands dry run or not, because it is what a dry run exists to produce; and what a collection
// task takes lives on GitHub, not in this repository.
function landedBy(done: DoneTask): { written: readonly string[]; appended: readonly string[]; deleted: readonly string[] } {
  const { policy } = done.held;
  const { pass } = done.ran;
  return {
    written: policy.dry_run ? [] : pass.written,
    appended: pass.appended,
    deleted: policy.dry_run || policy.kind === "collection" ? [] : pass.taken,
  };
}

/**
 * Run the tasks of one shard in order and file its record, and hand back what is left to land. Nothing here
 * stages, commits or pushes: landing is another unit's, so a person's command and a test can run a shard to see
 * what it would do. The run's identity, the commit, the day and the clocks are the caller's values, and the
 * checkout's config is read once before the first task, so a registry or a setting that would stop the record
 * stops the shard before it deletes anything.
 *
 * In order, and each step before the next: the tasks are bound, then each one runs with a context of its own, says
 * what it is about to run with and how it ended, and is held to what it owns before the next begins. A task that
 * fails ends its own row `failed` or `deferred`, and its siblings still run. Then the record is filed: one row for
 * each task, a dry run's too, in one file, so a shard of nothing but dry runs still writes one record. A shard a
 * check refuses has no record, and says how each task that ran before the refusal ended.
 *
 * What the tasks downloaded is read off the listing once they have run and held to `max_downloaded_mb`. Over it,
 * the result says so, and the record is still filed, because the downloads are paid for by the time the number is
 * known and stopping then would only stop the passes that shrink the tree.
 *
 * Time is held in the same way: a task is told how much of `max_shard_minutes` is left, counted from the start of this
 * call, and one that ignores it is not stopped here. A person's own command runs with `timeBudget: "none"`.
 */
export async function runShardTasks(input: RunShardTasksInput): Promise<ShardRun> {
  const identity = ShardIdentitySchema.parse(input.identity);
  const { names, repoRoot, declarations, events, committed, periodRange } = input;
  const clock = input.clock ?? SYSTEM_CLOCK;
  if (new Set(names).size !== names.length) throw new TaskInputError("a shard names each task once");
  if (periodRange !== null && names.length !== 1) throw new TaskInputError("a named period range runs one task, not a shard");
  const timeLeft = createShardTimeLeft(clock, input.timeBudget === "none" ? null : declarations.config.max_shard_minutes);

  const configRoot = join(repoRoot, CONFIG_FOLDER);
  const catalog = await readLedgerCatalog(configRoot);
  const binding = bindShardTasks(names, declarations, input.tables ?? GARDENER_TASKS, catalog);
  if ("refusal" in binding) return { check: binding.refusal, finished: [], downloaded_bytes: null, over_budget: false };
  const door = await readLedgerDoor(configRoot, GARDENER_LEDGER);

  const placed = binding.bound.map(held => ({
    held, range: periodRange ?? scheduledRange(held.name, held.policy, identity.today), folders: decideTaskFolders(held.policy, repoRoot, committed),
  }));
  let listing = input.listing ?? await FileListing.fromDisk(repoRoot, placed.flatMap(each => each.folders.listed), {
    paths: placed.flatMap(each => pathsForTask({ name: each.held.name, policy: each.held.policy, today: identity.today }, each.range, catalog)),
  });

  const done: DoneTask[] = [];
  const finished: FinishedTask[] = [];
  for (const { held, range, folders } of placed) {
    const { name, policy } = held;
    const context: TaskContext = {
      repo_root: repoRoot, today: identity.today, policy, run_id: identity.run_id, attempt: identity.attempt, job: SHARD_JOB,
      shard: identity.shard, git_sha: identity.revision, owned_folders: folders.walk, listing: listing.within(folders.listed),
      first_ledger_year: declarations.config.first_ledger_year, operator_range: periodRange, period_range: range,
      time_left_ms: timeLeft,
    };
    // One context for each task, a child of the run's, so every line a task says is told from its siblings'.
    const emit = createGardenerEventEmitter({ ...events, context: createChildContext(events.context) });
    emit("TaskPlanned", createTaskPlannedData({
      task: name, policy, shard: identity.shard, run_id: identity.run_id, attempt: identity.attempt, today: identity.today,
      operatorRange: periodRange, absent: folders.absent,
    }));
    const run = () => runOneTask(held, context, emit, clock);
    const ran = await (input.timeTask === undefined ? run() : input.timeTask(name, run));
    const said = createTaskFinishedData(ran.pass, {
      task: name, durationMs: ran.durationMs, failure: ran.failure, collection: policy.kind === "collection" ? policy.collection : null,
    });
    // Said the moment the task returns, so a later refusal of the whole shard cannot hide how a task ended.
    emit("TaskFinished", said);
    finished.push(said);
    const check = checkTaskWrites({
      task: name, kind: policy.kind, pass: ran.pass, owned: held.owned, appendsTo: policy.appends_to, catalog, today: identity.today,
    });
    if (check !== null) return { check, finished, downloaded_bytes: null, over_budget: false };
    const finishedTask: DoneTask = { held, context, ran };
    done.push(finishedTask);
    const landed = landedBy(finishedTask);
    listing = listing.settled({ written: [...landed.written, ...landed.appended], deleted: landed.deleted });
  }

  const downloaded = listing.downloaded();
  const budget = readDownloadBudget(downloaded, declarations.config.max_downloaded_mb);
  if (budget.over_budget && downloaded !== null && budget.downloaded_bytes !== null) {
    createGardenerEventEmitter(events)("ShardOverDownloadBudget", createShardOverDownloadBudgetData(
      { shard: identity.shard, downloadedBytes: budget.downloaded_bytes, maxDownloadedMb: declarations.config.max_downloaded_mb }, downloaded,
    ));
  }
  // Read once, after the last check: every row of the record says the same instant its work ended.
  const workEndedAt = instantOf(clock.now());
  // `cone_bytes` stays empty. The shard that ran in production never weighed the folders its tasks own, although the
  // column exists and the docs say every row carries it; weighing them is its own piece of work, not this one's.
  const rows = done.map(each => rowOfPass(each.ran.pass, {
    task: each.held.name, context: each.context, durationMs: each.ran.durationMs, workEndedAt, coneBytes: null,
    downloadedBytes: budget.downloaded_bytes,
  }));
  const filing = checkRecordFiled(await recordGardenerShard({ repoRoot, door, identity, rows }), declareGardenerRecord(catalog).folders, identity.today);
  if (filing.check !== null) return { check: filing.check, finished, ...budget };

  const landed = done.map(landedBy);
  const written = sorted(landed.flatMap(each => each.written));
  const appended = sorted(landed.flatMap(each => each.appended));
  const deleted = sorted(landed.flatMap(each => each.deleted));
  // A shard that both writes and deletes one path is a shard whose tasks overlap, which no declaration allows.
  const writes = new Set([filing.path, ...written, ...appended]);
  if (deleted.some(path => writes.has(path))) throw new TaskInputError("one path is both written and deleted by the shard");
  return { check: null, finished, ...budget, record: filing.path, written, deleted, appended };
}
