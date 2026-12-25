/** Which UTC months does one month step close, oldest first, and where does it hold one or stop short? */
import { MAX_CELLS_PER_WRITE_CALL } from "@idhazh/ledger-file-writer";
import type { PeriodsChosen } from "./choose-compaction-periods";
import { closeMonth } from "./close-month";
import { collectDecodedGarbage } from "./collect-decoded-garbage";
import { countLedgerColumns } from "./count-ledger-columns";
import { createDownloadOverBudgetData } from "./create-download-over-budget-data";
import { closableMonths, surveyMonthDays } from "./decide-month-close";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import { OverBudgetError } from "./declare-task-errors";
import { estimatePackCost } from "./estimate-pack-cost";
import { holdWaitingMonth } from "./hold-waiting-month";
import type { FileListing } from "./list-task-files";
import { LEDGER_FILE_FORMATS, compactPathOf, dailyMonthFolderOf } from "./name-ledger-folders";
import { namePeriodPaths } from "./name-period-paths";
import { monthsBetween } from "./name-utc-periods";
import { prepareStepFetch } from "./prepare-step-fetch";
import { compactFile } from "./read-named-trees";
import { refusePeriod } from "./refuse-period";
import { stopOverDownloadBudget } from "./stop-over-download-budget";
import type { DayTaking } from "./take-day";

export type CoarseStep = DayTaking & Readonly<{ chosen: PeriodsChosen }>;

// The stops the step met, and the listing with the paths it named.
export type CoarseStepDone = Readonly<{ stops: readonly Stop[]; listing: FileListing }>;

/**
 * Each month closes in turn and moves the monthly mark. The first month a raw day waits in is held, and it and the
 * later ones wait; a refusal or a budget ends the step.
 */
export async function runMonthStep(step: CoarseStep): Promise<CoarseStepDone> {
  const { context, policy, chosen, folders, record, declaration, emit } = step;
  const choice = chosen.months;
  const done = (stops: readonly Stop[], listing: FileListing): CoarseStepDone => ({ stops, listing });
  // A named range leaves out a month that closes before any month it names, so a person must widen the range.
  if (choice.stopped_because === "deferred" && choice.resume_from !== null) {
    const stop = refusePeriod(emit, policy.ledger, { step: "close-months", period: choice.resume_from, fault: "range-starts-late" });
    return done([stop], step.listing);
  }
  if (choice.first === null || choice.last === null) return done([], step.listing);
  const months = monthsBetween(choice.first, choice.last);
  const paths = months.flatMap(month => [
    dailyMonthFolderOf(folders, month),
    ...LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, "monthly", month, format)),
  ]);
  const listing = await namePeriodPaths({ listing: step.listing, folders, record, emit, months, paths });
  const closing = closableMonths(months, record.rawDays);
  const columns = countLedgerColumns(declaration);
  const held = record.entriesNow();
  const { fits, over } = await prepareStepFetch({
    listing, periods: closing,
    fetchOf: month => {
      const own = compactFile(listing, folders, "monthly", month);
      return { folders: [dailyMonthFolderOf(folders, month)], beside: own === null ? [] : [own] };
    },
    costOf: month => {
      const days = surveyMonthDays(month, held, record.marks).counted;
      return estimatePackCost(days.flatMap(day => held.daily.get(day) ?? []), columns);
    },
    timeLeftMs: context.time_left_ms(), maxCells: MAX_CELLS_PER_WRITE_CALL,
  });
  if (over?.budget === "bytes") emit("DownloadOverBudget", createDownloadOverBudgetData(policy.ledger, over));

  const taking: DayTaking = { ...step, listing };
  for (const [position, month] of months.entries()) {
    try {
      // A month a raw day waits in is held, and nothing after it closes.
      if (position >= closing.length) {
        const stop = await holdWaitingMonth(taking, month);
        return done(stop === null ? [] : [stop], listing);
      }
      if (over !== null && position === fits.length) {
        if (over.budget === "cells") {
          refusePeriod(emit, policy.ledger, { step: "close-months", period: month, fault: "manual-action", reason: "write-too-large" });
        }
        return done([over.stop], listing);
      }
      const stop = await closeMonth(taking, month);
      collectDecodedGarbage();
      if (stop !== null) return done([stop], listing);
    } catch (error) {
      if (!(error instanceof OverBudgetError)) throw error;
      return done([stopOverDownloadBudget(emit, policy.ledger, month, error)], listing);
    }
    record.advance("monthly", month);
  }
  return done(choice.stopped_because === "ceiling" && choice.resume_from !== null ? [stopAtCeiling(choice.resume_from)] : [], listing);
}
