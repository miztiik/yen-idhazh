/** What does one year no index names yet end with: its own file kept, a year built from its months or a refusal? */
import { adoptPackedFile, isAdoptionRefusal, type AdoptedFile } from "./adopt-packed-file";
import { buildYearFromMonths, type YearPacked } from "./build-year-from-months";
import { classifyError, faultOf } from "./classify-task-error";
import { countYearMonths } from "./decide-year-pack";
import { keepOwnYearFile } from "./keep-own-year-file";
import { refusePeriod } from "./refuse-period";
import type { DayTaking } from "./take-day";

/** A fetch past the budget throws before anything is decided. */
export async function packYear(taking: DayTaking, year: string): Promise<YearPacked> {
  const { context, policy, listing, folders, door, declaration, record, emit } = taking;
  let own: AdoptedFile | null;
  try {
    own = await adoptPackedFile({
      repoRoot: context.repo_root, listing, folders, door, declaration, period: "yearly", covers: year,
    });
  } catch (error) {
    if (!isAdoptionRefusal(error)) throw error;
    const stop = refusePeriod(emit, policy.ledger, {
      step: "pack-years", period: year, fault: faultOf(classifyError(error)), failure: error,
    });
    return { stop, listing };
  }
  if (own !== null) return { stop: keepOwnYearFile(taking, year, own), listing };
  return buildYearFromMonths(taking, year, countYearMonths(year, record.entriesNow(), record.marks));
}
