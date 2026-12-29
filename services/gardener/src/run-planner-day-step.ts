/** Which periods does one planner day step take, in what order, and where does it stop short? */
import { classifyRawDays } from "./classify-raw-days";
import { collectDecodedGarbage } from "./collect-decoded-garbage";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import type { FileListing } from "./list-task-files";
import { nameDaysBeforeFirst } from "./name-days-before-first";
import { compactPathOf } from "./name-ledger-folders";
import { dayFilePathsOf, namePeriodPaths } from "./name-period-paths";
import { plannerRawFilesOf } from "./name-planner-sources";
import { daysFromTo } from "./name-utc-periods";
import { planPlannerWork } from "./plan-planner-work";
import { refusePeriod } from "./refuse-period";
import { splitHistoricalRawFiles } from "./split-historical-raw-files";
import { takePlannerPeriod, type PlannerStep } from "./take-planner-period";

// A day at or below the mark whose raw files are all an older row version has nothing left to take.
async function rawDaysToTake({ context, declaration, folders, record }: PlannerStep, listing: FileListing) {
  const mark = record.marks.daily;
  const days: string[] = [];
  for (const day of record.rawDays) {
    if (mark !== null && day <= mark) {
      const files = plannerRawFilesOf(listing, folders, day);
      const { current, historical } = await splitHistoricalRawFiles(context.repo_root, declaration, files);
      if (historical.length > 0 && current.length === 0) continue;
    }
    days.push(day);
  }
  return days;
}

/**
 * A closed period that raw files landed in, the days that wait to be taken again, the new days and the days that move
 * the ledger's start back make one list, taken to the cap of `max_periods_per_run` and the budgets. A day is taken by
 * the coarsest period that holds it. The first refusal or stop at the ceiling ends the step, and a raw day no period
 * can take refuses the step before it takes any.
 */
export async function runPlannerDayStep(step: PlannerStep): Promise<readonly Stop[]> {
  const { policy, chosen, folders, record, changes, emit } = step;
  const choice = chosen.days;
  // A named range leaves out a day that is due before any day it names, so a person must widen the range.
  if (choice.stopped_because === "deferred" && choice.resume_from !== null) {
    return [refusePeriod(emit, policy.ledger, { step: "pack-days", period: choice.resume_from, fault: "range-starts-late" })];
  }

  const newDays = choice.first === null || choice.last === null ? [] : daysFromTo(choice.first, choice.last);
  const named = [...(chosen.rerun_span === null ? [] : daysFromTo(...chosen.rerun_span)), ...newDays];
  let listing = await namePeriodPaths({ listing: step.listing, folders, record, emit, days: named, paths: dayFilePathsOf(folders, named) });
  const entries = record.entriesNow();
  const monthlyEntries = new Set(entries.monthly.keys());
  const yearlyEntries = new Set(entries.yearly.keys());
  const rawDays = await rawDaysToTake(step, listing);
  const { again } = classifyRawDays({ rawDays, marks: record.marks, monthlyEntries, yearlyEntries });
  const backfill = nameDaysBeforeFirst(again, entries);
  listing = await namePeriodPaths({ listing, folders, record, emit, days: backfill, paths: dayFilePathsOf(folders, backfill) });

  // A period this pass already wrote holds its raw files, which are on disk and staged for deletion until the commit.
  const written = new Set(changes.writes.map(write => write.path));
  const plan = planPlannerWork({
    rawDays, days: [...newDays, ...backfill], marks: record.marks, monthlyEntries, yearlyEntries,
    isWritten: (period, covers) => written.has(compactPathOf(folders, period, covers)),
  });
  if (plan.status === "refused") {
    return [refusePeriod(emit, policy.ledger, { step: "pack-days", period: plan.day, fault: "no-month-to-reopen" })];
  }

  const stops: Stop[] = [];
  let taken = 0;
  for (const work of plan.items) {
    if (taken === policy.max_periods_per_run) {
      stops.push(stopAtCeiling(work.covers));
      break;
    }
    const outcome = await takePlannerPeriod({ ...step, listing }, work);
    listing = outcome.listing;
    collectDecodedGarbage();
    if (outcome.stop !== null) {
      stops.push(outcome.stop);
      if (outcome.stop.fault !== null || outcome.stop.because === "ceiling") break;
    }
    taken += 1;
  }
  if (stops.length === 0 && choice.stopped_because === "ceiling" && choice.resume_from !== null) return [stopAtCeiling(choice.resume_from)];
  return stops;
}
