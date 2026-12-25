/** Which of a step's periods fit the budgets left, and are their files on disk before the step reads them? */
import type { PackCost } from "./estimate-pack-cost";
import { fitPeriodsToBudgets } from "./fit-periods-to-budgets";
import type { FittedPeriods } from "./fit-periods-to-budgets";
import type { FileListing } from "./list-task-files";

/** What reading one period downloads: these folders whole, and these files with the files beside them. */
export type PeriodFetch = Readonly<{ folders: readonly string[]; beside?: readonly string[] }>;

/**
 * The longest run of periods, oldest first, that fits the shard's download budget, its time left and the writer's size,
 * judged from the listing's sizes with nothing downloaded; then one download brings every file of that run.
 */
export async function prepareStepFetch(input: {
  listing: FileListing;
  periods: readonly string[];
  fetchOf: (period: string) => PeriodFetch;
  costOf: (period: string) => PackCost | null;
  // What is left of the shard's time, or null when it answers to none.
  timeLeftMs: number | null;
  maxCells: number | null;
}): Promise<FittedPeriods> {
  const { listing, periods, fetchOf, costOf, timeLeftMs, maxCells } = input;
  const room = listing.room();
  const fitted = fitPeriodsToBudgets(periods, period => {
    const { folders, beside = [] } = fetchOf(period);
    return { lacking: listing.lacking(folders, { beside }), cost: costOf(period) };
  }, {
    bytes: room === null || listing.budget === null ? null : { room, whole: listing.budget },
    // A task is told only what is left of the shard's time, so running short of it ends a step at the ceiling and never fails it.
    time: timeLeftMs === null ? null : { left: timeLeftMs, whole: Number.POSITIVE_INFINITY },
    maxCells,
  });
  const fetches = fitted.fits.map(fetchOf);
  await listing.fetchWithinBudget(fetches.flatMap(each => each.folders), { beside: fetches.flatMap(each => each.beside ?? []) });
  return fitted;
}
