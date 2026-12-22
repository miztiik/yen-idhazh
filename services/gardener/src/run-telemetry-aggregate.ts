/** Which item-health months are past full grain, and what is kept of them before their rows go? */
import { posix } from "node:path";
import { lookbackPeriodsOf } from "@idhazh/common-contracts";
import type { ItemHealthSummaryRow, RetentionPolicy } from "@idhazh/common-contracts";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { LEDGER_DECLARATIONS } from "@idhazh/ledger-file-writer";
import { createLedgerDayReader } from "./create-ledger-day-reader";
import type { LedgerDayReader } from "./create-ledger-day-reader";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import { ManualActionError, TaskInputError } from "./declare-task-errors";
import type { NamedTask } from "./declare-task-function";
import type { Pass } from "./declare-task-pass";
import { ITEM_HEALTH_SUMMARY_LEDGER } from "./declare-summary-writer";
import { fileItemHealthSummaries } from "./file-item-health-summaries";
import { createItemHealthFold } from "./fold-item-health-rows";
import { compactIndexPathOf, compactPathOf, rawRootOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";
import { daysInMonth, monthsBefore, monthsBetween } from "./name-utc-periods";
import { planItemHealthSummaryFiles } from "./plan-item-health-summary-files";
import { readDoorLedger } from "./read-door-ledger";
import { readLedgerIndexes } from "./read-ledger-indexes";
import { compactFile, heldMonths, rawDays } from "./read-named-trees";
import { retentionPolicyOf } from "./read-retention-policy";
import { firstDayOf, firstKeptMonth, takeFiles } from "./take-retention-files";

// The census files one row per item per run, and past the full-grain series a month is folded to one row per UTC day
// and stage and filed through the ledger door into the summary ledger, read back before the pass reports it. The rows
// themselves are not this task's and it deletes none: the item-health compaction's monthly window reaches further back
// than the full-grain series, so a month is summarised before anything can take its rows. Each day is read settled
// through the ledger's own declaration, because a re-run files a second attempt beside the first, and folding both would
// count an item twice.
//
// The declaration reads both item-health folders and the summary's raw folder, so their names are listed for this task
// whichever shard it lands in, and a due month is found from those names alone. Only a due month's folders are fetched,
// with the compact indexes, which say which file serves each day, and the month's own file and its year's: a census
// that is a year file when the month falls due is read from that file, so it is fetched with the rest.
//
// A month already summarised is not folded again. The summary's raw folder need not be in the checkout yet: the first
// summary a pass files is what creates it, so a due month never waits on it. A dry run folds every due month in memory
// and files nothing, so its finished event names each summary file it would write.

// The series name the declaration keys its full-grain window by: the declaration's own key, which the set-level rule
// that holds the series to the window names as well. A declaration with no series keeps its census for its `window`.
export const FULL_GRAIN_SERIES = "full-grain";

const ITEM_HEALTH = LEDGER_DECLARATIONS["item-health"];

/** The `YYYY-MM` months of the full-grain series that have expired: the scheduled lookback before the boundary, or the months a person named. */
function expiredMonths(context: TaskContext, policy: RetentionPolicy, keepFrom: string | null): string[] {
  if (keepFrom === null) return [];
  if (context.period_range === null) return monthsBefore(keepFrom, lookbackPeriodsOf(policy) + 1);
  const [start, end] = context.period_range;
  const requested = monthsBetween(start, end);
  if ((requested.at(-1) ?? "") >= keepFrom) {
    throw new TaskInputError(`backlog range ${start} through ${end} must end before the kept-month boundary ${keepFrom}`);
  }
  return requested;
}

const daysOfMonth = (month: string): string[] => Array.from({ length: daysInMonth(month) }, (_unused, offset) => `${month}-${String(offset + 1).padStart(2, "0")}`);

/** Bring a due month's names' files to the checkout: its folders and the compact indexes, and its own file and its year's beside them. */
async function fetchDueMonths(context: TaskContext, itemHealth: LedgerFolders, due: readonly string[]): Promise<void> {
  const { listing } = context;
  const raw = rawRootOf(itemHealth);
  const folders = [
    posix.dirname(compactIndexPathOf(itemHealth, "daily")),
    ...due.map(month => `${raw}/${month.slice(0, 4)}/${month.slice(5, 7)}`),
    ...due.map(month => posix.dirname(compactPathOf(itemHealth, "daily", `${month}-01`))),
  ];
  const packed = new Set(due.flatMap(month => [
    compactFile(listing, itemHealth, "monthly", month), compactFile(listing, itemHealth, "yearly", month.slice(0, 4)),
  ]).filter(path => path !== null));
  await listing.fetch(folders, { beside: [...packed] });
}

/** One month of rows, read a day at a time and counted into the running totals, so no day's rows outlive it. */
async function foldMonth(reader: LedgerDayReader<ItemHealthRow>, month: string): Promise<ItemHealthSummaryRow[]> {
  const fold = createItemHealthFold();
  for (const day of daysOfMonth(month)) {
    for (const row of await reader.readDay(day)) fold.add(row);
  }
  return fold.finish();
}

/** Summarise each due month, file the summaries and read them back, and delete nothing. */
export async function runTelemetryAggregate(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const policy = retentionPolicyOf(context, TELEMETRY_AGGREGATE_TASK.name);
  const keepFrom = firstKeptMonth(policy.series?.[FULL_GRAIN_SERIES] ?? policy.window, context.today);
  const expired = expiredMonths(context, policy, keepFrom);
  // Both doors are read before anything is folded, so a registry or a setting the summaries cannot be filed with stops the pass first.
  const itemHealth = await readDoorLedger(context.repo_root, ITEM_HEALTH.ledger);
  const summary = await readDoorLedger(context.repo_root, ITEM_HEALTH_SUMMARY_LEDGER);

  // A window that expires nothing reads no names: a `forever` series folds nothing.
  let due: string[] = [];
  if (expired.length > 0) {
    const held = new Set(heldMonths(context.listing, itemHealth.folders, emit));
    const summarised = new Set(rawDays(context.listing, summary.folders, emit, { months: expired }).map(day => day.slice(0, 7)));
    due = expired.filter(month => held.has(month) && !summarised.has(month));
  }
  if (due.length > 0 && !policy.dry_run && summary.door.registryEntry.lifecycle_status !== "active") {
    throw new ManualActionError(
      `the ${ITEM_HEALTH_SUMMARY_LEDGER} family takes no new rows, so a month cannot be summarised into it, and a month nothing recorded is summarised again at the next wake`,
    );
  }

  const summaries = new Map<string, ItemHealthSummaryRow[]>();
  if (due.length > 0) {
    await fetchDueMonths(context, itemHealth.folders, due);
    const reader = createLedgerDayReader({
      repoRoot: context.repo_root, listing: context.listing, folders: itemHealth.folders, registration: itemHealth.door.registryEntry,
      declaration: ITEM_HEALTH, indexes: await readLedgerIndexes({
        repoRoot: context.repo_root, listing: context.listing, ledger: ITEM_HEALTH.ledger, folders: itemHealth.folders,
      }),
    });
    // A refused month must not leave the file it was reading in memory for the tasks that run after this one in the shard.
    try {
      for (const month of due) summaries.set(month, await foldMonth(reader, month));
    } finally {
      reader.release();
    }
  }

  const written: string[] = [];
  for (const [month, rows] of summaries) {
    written.push(...(policy.dry_run ? planItemHealthSummaryFiles(context, summary, rows) : await fileItemHealthSummaries(context, summary, month, rows)));
  }
  const outcome = await takeFiles(context, [], { collection: rawRootOf(summary.folders), firstKept: firstDayOf(keepFrom), emit });
  return { ...outcome, written };
}

export const TELEMETRY_AGGREGATE_TASK = {
  name: "telemetry-aggregate", kind: "retention", ownedLedgers: [ITEM_HEALTH_SUMMARY_LEDGER], run: runTelemetryAggregate,
} as const satisfies NamedTask;
