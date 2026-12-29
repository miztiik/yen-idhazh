/** What does one planner period end with when a step takes it: a maintained file, a refusal or a stop at a budget? */
import type { CompactionStep } from "@idhazh/common-contracts";
import { maintainLedgerPeriod, type PlannerLedgerDeclaration } from "@idhazh/ledger-file-writer";
import type { PeriodsChosen } from "./choose-compaction-periods";
import { createDownloadOverBudgetData } from "./create-download-over-budget-data";
import type { Stop } from "./declare-compaction-stop";
import type { PeriodEntry } from "./declare-period-entries";
import { ESTIMATED_MILLISECONDS_PER_PACK } from "./estimate-pack-cost";
import type { FileListing } from "./list-task-files";
import { mapPlannerResult } from "./map-planner-result";
import { compactPathOf, type LedgerPeriod } from "./name-ledger-folders";
import { namePlannerPeriod, plannerFetchOf, plannerSourcesOf } from "./name-planner-sources";
import { faultOfPlannerRefusal } from "./name-refusal-fault";
import type { PlannerWork } from "./plan-planner-work";
import { prepareStepFetch } from "./prepare-step-fetch";
import { refusePeriod, type PeriodRefused } from "./refuse-period";
import { splitHistoricalRawFiles } from "./split-historical-raw-files";
import type { DayTaking } from "./take-day";

/** What every period of a planner step is taken with: a day step's, with a planner ledger's declaration. */
export type PlannerTaking = Omit<DayTaking, "declaration"> & Readonly<{ declaration: PlannerLedgerDeclaration<object> }>;

export type PlannerStep = PlannerTaking & Readonly<{ chosen: PeriodsChosen }>;

/** The stop the period made, if it made one, and the listing with the paths it named. */
export type PlannerTaken = Readonly<{ stop: Stop | null; listing: FileListing }>;

const STEP_OF = { daily: "pack-days", monthly: "close-months", yearly: "pack-years" } as const satisfies Record<LedgerPeriod, CompactionStep>;

const CHILD_PERIOD_OF = { daily: null, monthly: "daily", yearly: "monthly" } as const satisfies Record<LedgerPeriod, LedgerPeriod | null>;

export async function takePlannerPeriod(taking: PlannerTaking, work: PlannerWork): Promise<PlannerTaken> {
  const { context, policy, folders, door, declaration, record, changes, writer, stagingRoot, emit } = taking;
  const { period, covers, reopened } = work;
  const listing = await namePlannerPeriod({ listing: taking.listing, folders, record, emit, named: work });
  const refuse = (refused: Omit<PeriodRefused, "step" | "period">): PlannerTaken => ({
    listing,
    stop: refusePeriod(emit, policy.ledger, { step: reopened ? "reopen-months" : STEP_OF[period], period: covers, ...refused }),
  });

  const previous = record.entry(period, covers);
  const childPeriod = CHILD_PERIOD_OF[period];
  const children = childPeriod === null
    ? []
    : [...record.entriesNow()[childPeriod].values()].filter(entry => entry.covers.startsWith(`${covers}-`));
  // An index that says a file is there while it is not is never packed over: the rows it names would be lost silently.
  const lacks = (level: LedgerPeriod, entry: PeriodEntry): boolean =>
    entry.state === "packed" && !listing.holds(compactPathOf(folders, level, entry.covers));
  if ((previous !== undefined && lacks(period, previous)) || (childPeriod !== null && children.some(entry => lacks(childPeriod, entry)))) {
    return refuse({ fault: "packed-file-unreadable", ledgerFault: "file-missing" });
  }

  const { over } = await prepareStepFetch({
    listing, periods: [covers],
    fetchOf: () => plannerFetchOf(listing, folders, work),
    costOf: () => ({ cells: 0, milliseconds: ESTIMATED_MILLISECONDS_PER_PACK }),
    timeLeftMs: context.time_left_ms(), maxCells: null,
  });
  if (over !== null) {
    if (over.budget === "bytes") emit("DownloadOverBudget", createDownloadOverBudgetData(policy.ledger, over));
    return { listing, stop: over.stop };
  }

  const sources = plannerSourcesOf(listing, folders, work);
  const raw = await splitHistoricalRawFiles(context.repo_root, declaration, sources.raw);
  const result = await maintainLedgerPeriod({
    root: context.repo_root, declaration, registry: door.registryEntry, settings: door.ledgerSettings, period, covers,
    sources: { raw: raw.current, compact: sources.compact }, maxRawFiles: policy.max_raw_files_per_period, writer, stagingRoot,
  });
  if (result.status === "refused") {
    return refuse({
      fault: faultOfPlannerRefusal(result.reason),
      ...(result.reason === "missing-local-member" ? { ledgerFault: "file-missing" as const } : {}),
      reason: result.reason,
    });
  }
  // Only a door period is compared with the file already there, which is all that answers `verified`.
  if (result.status === "verified") throw new Error(`${covers} of ${declaration.ledger} was answered verified`);
  const leftInPlace = raw.historical.length;
  return { listing, stop: mapPlannerResult({ listing, record, changes, period, covers, reopened, previous, children, result, leftInPlace }) };
}
