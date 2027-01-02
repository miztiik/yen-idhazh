/** What does one compaction wake do for one ledger, from reading its marks to the pass it records? */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, type LedgerDeclaration } from "@idhazh/ledger-file-writer";
import { addIndexWrites } from "./add-index-writes";
import { applyChangeSet } from "./apply-change-set";
import { chooseCompactionPeriods } from "./choose-compaction-periods";
import { chooseFirstRunMonths } from "./choose-first-run-months";
import { createCompactionPass, createPeriodsTaken } from "./create-compaction-pass";
import { containsPath } from "./decide-owned-folders";
import { ChangeSet } from "./declare-change-set";
import type { Stop } from "./declare-compaction-stop";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { LedgerRecord } from "./declare-ledger-record";
import type { PeriodEntries } from "./declare-period-entries";
import { periodTakerOf } from "./declare-period-taker";
import { isServedCompactionPolicy, type ServedCompactionPolicy } from "./declare-served-compaction-policy";
import type { TaskContext } from "./declare-task-context";
import { OverBudgetError, TaskInputError } from "./declare-task-errors";
import type { ServedTask } from "./declare-task-function";
import { createPass, passHasMoreToDo, type Pass } from "./declare-task-pass";
import type { FileListing } from "./list-task-files";
import { mergeRootPasses } from "./merge-root-passes";
import { nameIdleOutcome } from "./name-idle-outcome";
import {
  COMPACT_DIRNAME, INDEX_DIRNAME, RAW_DIRNAME, STATE_DIRNAME, compactFolderOf, type LedgerFolders,
} from "./name-ledger-folders";
import { newestDueDay } from "./name-newest-due-day";
import { namePeriodPaths } from "./name-period-paths";
import { dayBounds } from "./name-utc-periods";
import { STAGING_FOLDER } from "./name-staging-folder";
import { readDoorLedger } from "./read-door-ledger";
import { readLedgerRecord } from "./read-ledger-record";
import { rebuildAbsentIndexes } from "./rebuild-absent-indexes";
import { runExpiryStep } from "./run-expiry-step";
import { stopOverDownloadBudget } from "./stop-over-download-budget";

// The producer each file the pass writes names in its footer. A format word.
const PRODUCER = "gardener.tasks.compaction";

function declarationOf(ledger: string): LedgerDeclaration<object> {
  const declarations: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;
  const declaration = Object.hasOwn(declarations, ledger) ? declarations[ledger] : undefined;
  if (declaration === undefined) throw new TaskInputError(`compaction serves no ledger ${ledger}: it has no ledger declaration`);
  return declaration;
}

// Indexes, or the files an absent one is rebuilt from, too large for what is left of the shard's download budget leave
// the ledger as it was.
function stopAtIndexes(
  context: TaskContext, emit: EmitGardenerEvent, policy: ServedCompactionPolicy, folders: LedgerFolders, error: OverBudgetError,
): Pass {
  const stop = stopOverDownloadBudget(emit, policy.ledger, `${compactFolderOf(folders)}/${INDEX_DIRNAME}`, error);
  const range = context.operator_range === null ? null : dayBounds(context.operator_range[0], context.operator_range[1]);
  return createPass({
    collection: policy.ledger, since: range === null ? null : range[0], until: range === null ? newestDueDay(policy, context.today) : range[1],
    ceiling: null, dry_run: policy.dry_run, seen: 0, selected: 0, taken: [], bytes_freed: 0,
    stopped_because: stop.because, resume_from: stop.resume_from, fault: stop.fault,
  });
}

/**
 * Every decision is made before anything under `state/` changes: the marks are read, an absent index rebuilt, expired
 * years taken, the periods chosen and taken into a change set, the indexes added to it, and the whole set applied once,
 * never on a dry run. A trial root's segments sit after the tier, so its ledger files under `state/<tier>/<segments>/`.
 */
async function compactRoot(
  context: TaskContext, policy: ServedCompactionPolicy, segments: readonly string[], emit: EmitGardenerEvent,
): Promise<Pass> {
  const { repo_root: repoRoot, today, operator_range: operatorRange } = context;
  const { ledger } = policy;
  const taker = periodTakerOf(declarationOf(ledger));
  const { door, folders } = await readDoorLedger(repoRoot, ledger, segments);
  const changes = new ChangeSet();
  let record: LedgerRecord;
  let before: PeriodEntries;
  let listing: FileListing;
  try {
    record = await readLedgerRecord({ repoRoot, listing: context.listing, ledger, folders, emit });
    // Kept from before any rebuild, so a rebuilt entry counts as one this pass wrote.
    before = record.entriesNow();
    listing = await rebuildAbsentIndexes({
      context, policy, listing: context.listing, folders, door, adoptFile: taker.adoptFile, record, changes,
    });
  } catch (error) {
    if (!(error instanceof OverBudgetError)) throw error;
    return stopAtIndexes(context, emit, policy, folders, error);
  }

  // A dry run commits nothing, so its tree keeps the files the indexes name before any step, a rebuilt index included.
  const dryRunEntries = record.entriesNow();
  const expiry = await runExpiryStep({ policy, today, operatorRange, listing, folders, record, changes, emit });
  const months = chooseFirstRunMonths({ policy, today, dailyMark: record.marks.daily, operatorRange });
  listing = await namePeriodPaths({ listing: expiry.listing, folders, record, emit, months });
  const indexed = record.entriesNow();
  const chosen = chooseCompactionPeriods({
    ledger, policy, today, operatorRange, marks: record.marks,
    indexed: { daily: indexed.daily.keys(), monthly: indexed.monthly.keys() }, rawDays: record.rawDays,
  });
  emit("PeriodsChosen", { severity: "info", ...chosen });

  const stagingRoot = `${STAGING_FOLDER}/compact-${ledger}`;
  const staging = join(repoRoot, ...stagingRoot.split("/"));
  const writer: WriterIdentity = {
    run_id: context.run_id, attempt: context.attempt, job: context.job, pipeline_name: null, task_name: null,
    shard: context.shard, producer: PRODUCER, git_sha: context.git_sha,
  };
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  let stops: readonly Stop[];
  try {
    // Years, then months, then days: a period whose last part this pass writes waits for the next wake.
    const step = { context, policy, chosen, folders, door, record, changes, writer, stagingRoot, emit };
    const yearStep = await taker.takeYears({ ...step, listing });
    const monthStep = await taker.takeMonths({ ...step, listing: yearStep.listing });
    const dayStops = await taker.takeDays({ ...step, listing: monthStep.listing });
    stops = [...expiry.stops, ...yearStep.stops, ...monthStep.stops, ...dayStops];
    addIndexWrites({ changes, record, folders, ledger });
    if (!policy.dry_run) await applyChangeSet(repoRoot, changes);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  const after = record.entriesNow();
  return createCompactionPass({
    ledger,
    dryRun: policy.dry_run,
    operatorRange,
    newestDueDay: newestDueDay(policy, today),
    rawDaysListed: record.rawDaysListed,
    writes: changes.writes.map(write => write.path),
    deletes: changes.deletes,
    looked: changes.looked,
    stops,
    recovered: changes.recovered,
    idleOutcome: nameIdleOutcome(chosen),
    periods: createPeriodsTaken({
      before, after, expiredYears: expiry.expiredYears, setAsidePaths: changes.setAsidePaths, marks: record.marks,
    }),
    treeEntries: policy.dry_run ? dryRunEntries : after,
  });
}

// What a trial root's pass may see: the task's owned folders under it, in either tier.
function contextOfRoot(
  context: TaskContext, policy: ServedCompactionPolicy, root: string, segments: readonly string[],
): TaskContext {
  const tiers = [RAW_DIRNAME, COMPACT_DIRNAME].map(tier => [STATE_DIRNAME, tier, ...segments].join("/"));
  const owns = policy.owns.filter(folder => tiers.some(tier => containsPath(folder, tier)));
  if (owns.length === 0) throw new TaskInputError(`${root} has no owned folders for ${policy.ledger}`);
  return {
    ...context, owned_folders: context.owned_folders.filter(folder => owns.includes(folder)), listing: context.listing.within(owns),
  };
}

/**
 * A production compaction packs `state/` in one pass. A trial one runs a pass for each of its roots in order, stops
 * after the first that needs another wake, and records them as one.
 */
async function runCompaction(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const { policy } = context;
  if (policy.kind !== "compaction" || !isServedCompactionPolicy(policy)) {
    throw new TaskInputError("compaction takes a compaction declaration whose monthly window keeps every month");
  }
  if (policy.state_roots.length === 1 && policy.state_roots[0] === STATE_DIRNAME) return compactRoot(context, policy, [], emit);
  const passes: Pass[] = [];
  for (const root of policy.state_roots) {
    const segments = root.split("/").slice(1);
    const pass = await compactRoot(contextOfRoot(context, policy, root, segments), policy, segments, emit);
    passes.push(pass);
    if (passHasMoreToDo(pass)) break;
  }
  const merged = mergeRootPasses(passes);
  // A root left for a later wake was never read, so the ledger's total is not known.
  return passes.length < policy.state_roots.length ? { ...merged, stored_bytes: null } : merged;
}

export const COMPACTION_TASK: ServedTask = { kind: "compaction", run: runCompaction, ownedLedgers: [] };
