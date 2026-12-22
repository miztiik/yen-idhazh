/** Which UTC years does one year step pack, oldest first, and where does it stop short? */
import { MAX_CELLS_PER_WRITE_CALL } from "@idhazh/ledger-file-writer";
import { collectDecodedGarbage } from "./collect-decoded-garbage";
import { countLedgerColumns } from "./count-ledger-columns";
import { createDownloadOverBudgetData } from "./create-download-over-budget-data";
import { countYearMonths } from "./decide-year-pack";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import { OverBudgetError } from "./declare-task-errors";
import { estimatePackCost } from "./estimate-pack-cost";
import type { FileListing } from "./list-task-files";
import { LEDGER_FILE_FORMATS, compactPathOf, monthlyYearFolderOf } from "./name-ledger-folders";
import { namePeriodPaths } from "./name-period-paths";
import { shiftYear } from "./name-utc-periods";
import { packYear } from "./pack-year";
import { prepareStepFetch } from "./prepare-step-fetch";
import { compactFile } from "./read-named-trees";
import { refusePeriod } from "./refuse-period";
import type { CoarseStep, CoarseStepDone } from "./run-month-step";
import { stopOverDownloadBudget } from "./stop-over-download-budget";

/** Each year packs in turn and moves the yearly mark. A refusal or a budget ends the step. */
export async function runYearStep(step: CoarseStep): Promise<CoarseStepDone> {
  const { context, policy, chosen, folders, record, declaration, emit } = step;
  const choice = chosen.years;
  const done = (stops: readonly Stop[], listing: FileListing): CoarseStepDone => ({ stops, listing });
  if (choice === null) return done([], step.listing);
  // A named range leaves out a year that is packed before any year it names, so a person must widen the range.
  if (choice.stopped_because === "deferred" && choice.resume_from !== null) {
    const stop = refusePeriod(emit, policy.ledger, { step: "pack-years", period: choice.resume_from, fault: "range-starts-late" });
    return done([stop], step.listing);
  }
  const { first, last } = choice;
  if (first === null || last === null) return done([], step.listing);
  const years = Array.from({ length: Number(last) - Number(first) + 1 }, (_unused, offset) => shiftYear(first, offset));
  const paths = years.flatMap(year => [
    monthlyYearFolderOf(folders, year),
    ...LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, "yearly", year, format)),
  ]);
  let listing = await namePeriodPaths({ listing: step.listing, folders, record, emit, paths });
  const columns = countLedgerColumns(declaration);
  const held = record.entriesNow();
  const marks = record.marks;
  const { fits, over } = await prepareStepFetch({
    listing, periods: years,
    fetchOf: year => {
      const own = compactFile(listing, folders, "yearly", year);
      // A year with its own file is kept or refused from that file alone, so its months are not downloaded.
      return own === null ? { folders: [monthlyYearFolderOf(folders, year)], beside: [] } : { folders: [], beside: [own] };
    },
    costOf: year => compactFile(listing, folders, "yearly", year) !== null
      ? null
      : estimatePackCost(countYearMonths(year, held, marks).flatMap(month => held.monthly.get(month) ?? []), columns),
    timeLeftMs: context.time_left_ms(), maxCells: MAX_CELLS_PER_WRITE_CALL,
  });
  if (over?.budget === "bytes") emit("DownloadOverBudget", createDownloadOverBudgetData(policy.ledger, over));

  for (const [position, year] of years.entries()) {
    if (over !== null && position === fits.length) {
      if (over.budget === "cells") {
        refusePeriod(emit, policy.ledger, { step: "pack-years", period: year, fault: "manual-action", reason: "write-too-large" });
      }
      return done([over.stop], listing);
    }
    try {
      const packed = await packYear({ ...step, listing }, year);
      collectDecodedGarbage();
      listing = packed.listing;
      if (packed.stop !== null) return done([packed.stop], listing);
    } catch (error) {
      if (!(error instanceof OverBudgetError)) throw error;
      return done([stopOverDownloadBudget(emit, policy.ledger, year, error)], listing);
    }
    record.advance("yearly", year);
  }
  return done(choice.stopped_because === "ceiling" && choice.resume_from !== null ? [stopAtCeiling(choice.resume_from)] : [], listing);
}
