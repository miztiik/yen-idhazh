/** What does one compaction wake do for one ledger, from reading its marks to the pass it records? */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, type DoorLedgerDeclaration, type LedgerDeclaration } from "@idhazh/ledger-file-writer";
import { addIndexWrites } from "./add-index-writes";
import { applyChangeSet } from "./apply-change-set";
import { chooseCompactionPeriods } from "./choose-compaction-periods";
import { chooseFirstRunMonths } from "./choose-first-run-months";
import { createCompactionPass, createPeriodsTaken } from "./create-compaction-pass";
import { createDownloadOverBudgetData } from "./create-download-over-budget-data";
import { ChangeSet } from "./declare-change-set";
import { stopAtCeiling, stopForFault, type Stop } from "./declare-compaction-stop";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { LedgerRecord } from "./declare-ledger-record";
import { isServedCompactionPolicy, type ServedCompactionPolicy } from "./declare-served-compaction-policy";
import type { TaskContext } from "./declare-task-context";
import { ManualActionError, OverBudgetError, TaskInputError } from "./declare-task-errors";
import type { ServedTask } from "./declare-task-function";
import { createPass, type Pass } from "./declare-task-pass";
import { nameIdleOutcome } from "./name-idle-outcome";
import { INDEX_DIRNAME, compactFolderOf, type LedgerFolders } from "./name-ledger-folders";
import { newestDueDay } from "./name-newest-due-day";
import { namePeriodPaths } from "./name-period-paths";
import { dayBounds } from "./name-utc-periods";
import { readDoorLedger } from "./read-door-ledger";
import { readLedgerRecord } from "./read-ledger-record";
import { runDayStep } from "./run-day-step";

// The producer each file the pass writes names in its footer, and the scratch folder, which git ignores, where the
// files are built before they are moved into place. A format word and a place in the repository's layout.
const PRODUCER = "gardener.tasks.compaction";
const STAGING_FOLDER = "backend/var/gardener/staging";

function declarationOf(ledger: string): DoorLedgerDeclaration<object> {
  const declarations: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;
  const declaration = Object.hasOwn(declarations, ledger) ? declarations[ledger] : undefined;
  if (declaration?.storage !== "door") throw new TaskInputError(`compaction serves no ledger ${ledger}: it keeps no door files`);
  return declaration;
}

// Indexes too large for what is left of the shard's download budget leave the ledger as it was. One too large for the
// whole budget could never be fetched, so a person must act on it.
function stopAtIndexes(
  context: TaskContext, emit: EmitGardenerEvent, policy: ServedCompactionPolicy, folders: LedgerFolders, error: OverBudgetError,
): Pass {
  const indexFolder = `${compactFolderOf(folders)}/${INDEX_DIRNAME}`;
  const stop = error.needed > error.budget ? stopForFault(indexFolder, "manual-action") : stopAtCeiling(indexFolder);
  emit("DownloadOverBudget", createDownloadOverBudgetData(policy.ledger, {
    budget: "bytes", stop, needed: error.needed, room: error.room, whole: error.budget,
  }));
  const range = context.operator_range === null ? null : dayBounds(context.operator_range[0], context.operator_range[1]);
  return createPass({
    collection: policy.ledger, since: range === null ? null : range[0], until: range === null ? newestDueDay(policy, context.today) : range[1],
    ceiling: null, dry_run: policy.dry_run, seen: 0, selected: 0, taken: [], bytes_freed: 0,
    stopped_because: stop.because, resume_from: stop.resume_from, fault: stop.fault,
  });
}

/**
 * Every decision is made before anything under `state/` changes: the marks are read, the periods chosen and taken into
 * a change set, the indexes added to it, and the whole set applied once, never on a dry run.
 */
async function runCompaction(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const { policy, repo_root: repoRoot, today, operator_range: operatorRange } = context;
  if (policy.kind !== "compaction" || !isServedCompactionPolicy(policy)) {
    throw new TaskInputError("compaction takes a compaction declaration whose monthly window keeps every month");
  }
  const { ledger } = policy;
  const declaration = declarationOf(ledger);
  const { door, folders } = await readDoorLedger(repoRoot, ledger);
  let record: LedgerRecord;
  try {
    record = await readLedgerRecord({ repoRoot, listing: context.listing, ledger, folders, emit });
  } catch (error) {
    if (!(error instanceof OverBudgetError)) throw error;
    return stopAtIndexes(context, emit, policy, folders, error);
  }
  // Written back empty, a lost index would drop every period packed before from every read, and nothing here rebuilds one.
  const compactFolder = compactFolderOf(folders);
  if (context.owned_folders.includes(compactFolder) && !record.holdsEveryIndex) {
    throw new ManualActionError(`${compactFolder} holds packed files and lacks an index; restore it before compaction packs ${ledger}`);
  }

  const before = record.entriesNow();
  const months = chooseFirstRunMonths({ policy, today, dailyMark: record.marks.daily, operatorRange });
  const listing = await namePeriodPaths({ listing: context.listing, folders, record, emit, months });
  const chosen = chooseCompactionPeriods({
    ledger, policy, today, operatorRange, marks: record.marks,
    indexed: { daily: before.daily.keys(), monthly: before.monthly.keys() }, rawDays: record.rawDays,
  });
  emit("PeriodsChosen", { severity: "info", ...chosen });

  const stagingRoot = `${STAGING_FOLDER}/compact-${ledger}`;
  const staging = join(repoRoot, ...stagingRoot.split("/"));
  const writer: WriterIdentity = {
    run_id: context.run_id, attempt: context.attempt, job: context.job, pipeline_name: null, task_name: null,
    shard: context.shard, producer: PRODUCER, git_sha: context.git_sha,
  };
  const changes = new ChangeSet();
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  let stops: readonly Stop[];
  try {
    stops = await runDayStep({
      context, policy, chosen, listing, folders, door, declaration, record, changes, writer, stagingRoot, emit,
    });
    addIndexWrites({ changes, record, folders, ledger });
    if (!policy.dry_run) await applyChangeSet(repoRoot, changes);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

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
      before, after: record.entriesNow(), expiredYears: [], setAsidePaths: changes.setAsidePaths, marks: record.marks,
    }),
  });
}

export const COMPACTION_TASK: ServedTask = { kind: "compaction", run: runCompaction, ownedLedgers: [] };
