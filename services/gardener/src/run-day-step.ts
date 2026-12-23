/** Which UTC days does one day step take, in what order, and where does it stop short? */
import type { PeriodsChosen } from "./choose-compaction-periods";
import { classifyRawDays } from "./classify-raw-days";
import { collectDecodedGarbage } from "./collect-decoded-garbage";
import { createDownloadOverBudgetData } from "./create-download-over-budget-data";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import type { PeriodEntries } from "./declare-period-entries";
import { OverBudgetError } from "./declare-task-errors";
import { ESTIMATED_MILLISECONDS_PER_PACK } from "./estimate-pack-cost";
import { dayFilePathsOf, namePeriodPaths } from "./name-period-paths";
import { dailyMonthFolderOf } from "./name-ledger-folders";
import { rawDayFolderOf } from "./name-raw-day-folder";
import { addUtcDays, daysFromTo } from "./name-utc-periods";
import { prepareStepFetch } from "./prepare-step-fetch";
import { compactFile } from "./read-named-trees";
import { refusePeriod } from "./refuse-period";
import { reopenMonth } from "./run-reopen-month";
import { stopOverDownloadBudget } from "./stop-over-download-budget";
import { takeDay, type DayTaking } from "./take-day";

export type DayStep = DayTaking & Readonly<{ chosen: PeriodsChosen }>;

/** Every day from the oldest late day up to the ledger's first named day, newest first, so a stop leaves no hole. */
function daysBeforeFirst(late: readonly string[], entries: PeriodEntries): string[] {
  const named = [
    ...entries.daily.keys(),
    ...[...entries.monthly.keys()].map(month => `${month}-01`),
    ...[...entries.yearly.keys()].map(year => `${year}-01-01`),
  ].sort();
  const oldest = late[0];
  const first = named[0];
  if (oldest === undefined || first === undefined || oldest >= first) return [];
  return daysFromTo(oldest, addUtcDays(first, -1)).reverse();
}

/**
 * Each closed month raw files landed in re-opens first; then the days that wait to be taken again, then the new days,
 * then the days that move the ledger's start back, to the cap of `max_periods_per_run` and the budgets, which re-opens
 * and days share. A new day or a start day refused ends the step, so the daily mark stays below a new day and the start
 * has no hole; a re-open or a day taken again that is refused is passed over and does not count against the cap.
 */
export async function runDayStep(step: DayStep): Promise<readonly Stop[]> {
  const { context, policy, chosen, folders, record, emit } = step;
  const refuse = (day: string, fault: "range-starts-late" | "no-month-to-reopen"): Stop =>
    refusePeriod(emit, policy.ledger, { step: "pack-days", period: day, fault });
  const choice = chosen.days;
  // A named range leaves out a day that is due before any day it names, so a person must widen the range.
  if (choice.stopped_because === "deferred" && choice.resume_from !== null) return [refuse(choice.resume_from, "range-starts-late")];

  const newDays = choice.first === null || choice.last === null ? [] : daysFromTo(choice.first, choice.last);
  const named = [...(chosen.rerun_span === null ? [] : daysFromTo(...chosen.rerun_span)), ...newDays];
  let listing = await namePeriodPaths({ listing: step.listing, folders, record, emit, days: named, paths: dayFilePathsOf(folders, named) });
  const entries = record.entriesNow();
  const { reopen, refused, again } = classifyRawDays({
    rawDays: record.rawDays, marks: record.marks,
    monthlyEntries: new Set(entries.monthly.keys()), yearlyEntries: new Set(entries.yearly.keys()),
  });
  const backfill = daysBeforeFirst(again, entries);
  const late = again.filter(day => !backfill.includes(day));
  // A day taken again may sit outside the span named above, so its day file is named too.
  const older = [...late, ...backfill];
  listing = await namePeriodPaths({ listing, folders, record, emit, days: older, paths: dayFilePathsOf(folders, older) });
  const stops: Stop[] = refused.map(day => refuse(day, "no-month-to-reopen"));

  let taken = 0;
  for (const month of reopen) {
    if (taken === policy.max_periods_per_run) return [...stops, stopAtCeiling(month)];
    try {
      const reopened = await reopenMonth({ ...step, listing }, month);
      listing = reopened.listing;
      stops.push(...reopened.stops);
      if (!reopened.stops.some(stop => stop.fault !== null)) taken += 1;
    } catch (error) {
      if (!(error instanceof OverBudgetError)) throw error;
      return [...stops, stopOverDownloadBudget(emit, policy.ledger, month, error)];
    }
    collectDecodedGarbage();
  }
  const days = [...late, ...newDays, ...backfill];
  const reached = days.slice(0, late.length + policy.max_periods_per_run - taken);
  const { fits, over } = await prepareStepFetch({
    listing, periods: reached,
    fetchOf: day => ({
      folders: [
        rawDayFolderOf(folders, day),
        // The day's own file is read when the day is taken again or adopted, and it comes with the files beside it.
        ...(compactFile(listing, folders, "daily", day) === null ? [] : [dailyMonthFolderOf(folders, day.slice(0, 7))]),
      ],
    }),
    costOf: () => ({ cells: 0, milliseconds: ESTIMATED_MILLISECONDS_PER_PACK }),
    timeLeftMs: context.time_left_ms(), maxCells: null,
  });
  if (over?.budget === "bytes") emit("DownloadOverBudget", createDownloadOverBudgetData(policy.ledger, over));

  for (const [position, day] of days.entries()) {
    if (taken === policy.max_periods_per_run) return [...stops, stopAtCeiling(day)];
    if (over !== null && position === fits.length) return [...stops, over.stop];
    const fresh = record.marks.daily === null || day > record.marks.daily;
    const stop = await takeDay({ ...step, listing }, day);
    collectDecodedGarbage();
    if (stop !== null) stops.push(stop);
    if (stop !== null && stop.fault !== null) {
      if (fresh || backfill.includes(day)) return stops;
      continue;
    }
    taken += 1;
  }
  if (choice.stopped_because === "ceiling" && choice.resume_from !== null) stops.push(stopAtCeiling(choice.resume_from));
  return stops;
}
