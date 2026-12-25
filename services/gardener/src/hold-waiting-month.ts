/** What of a month that a raw day still waits in is recorded before the day step takes that day? */
import { adoptDayHoles, keepAdoptedDays } from "./adopt-day-holes";
import { isAdoptionRefusal, type AdoptedFile } from "./adopt-packed-file";
import { classifyError, faultOf } from "./classify-task-error";
import { surveyMonthDays } from "./decide-month-close";
import type { Stop } from "./declare-compaction-stop";
import { refusePeriod } from "./refuse-period";
import type { DayTaking } from "./take-day";

/**
 * The day step rebuilds a day from its indexed file and its raw files together, so the file of a day no entry names is
 * adopted now, or the rebuild would hold the raw rows alone. Nothing closes and no mark moves.
 */
export async function holdWaitingMonth(taking: DayTaking, month: string): Promise<Stop | null> {
  const { policy, record, emit } = taking;
  const { holes } = surveyMonthDays(month, record.entriesNow(), record.marks);
  let adopted: ReadonlyMap<string, AdoptedFile>;
  try {
    adopted = await adoptDayHoles(taking, holes);
  } catch (error) {
    if (!isAdoptionRefusal(error)) throw error;
    return refusePeriod(emit, policy.ledger, {
      step: "close-months", period: month, fault: faultOf(classifyError(error)), failure: error,
    });
  }
  keepAdoptedDays(taking, adopted);
  return null;
}
