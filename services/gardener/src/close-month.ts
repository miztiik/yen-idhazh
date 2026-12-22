/** What does one month no index names yet end with: its own file kept, a month built from its days or a refusal? */
import { adoptDayHoles } from "./adopt-day-holes";
import { adoptPackedFile, isAdoptionRefusal, type AdoptedFile } from "./adopt-packed-file";
import { buildMonthFromDays } from "./build-month-from-days";
import { classifyError, faultOf } from "./classify-task-error";
import { surveyMonthDays } from "./decide-month-close";
import type { Stop } from "./declare-compaction-stop";
import { keepOwnMonthFile } from "./keep-own-month-file";
import { daysOfMonth } from "./name-utc-periods";
import { compactFile } from "./read-named-trees";
import { refusePeriod } from "./refuse-period";
import type { DayTaking } from "./take-day";
import { uniteStamps } from "./unite-period-stamps";

/** Null when the month is closed and its days leave the daily index. A fetch past the budget throws first. */
export async function closeMonth(taking: DayTaking, month: string): Promise<Stop | null> {
  const { context, policy, listing, folders, door, declaration, record, emit } = taking;
  const refuse = (failure: Error): Stop => refusePeriod(emit, policy.ledger, {
    step: "close-months", period: month, fault: faultOf(classifyError(failure)), failure,
  });

  let own: AdoptedFile | null;
  try {
    own = await adoptPackedFile({
      repoRoot: context.repo_root, listing, folders, door, declaration, period: "monthly", covers: month,
    });
  } catch (error) {
    if (!isAdoptionRefusal(error)) throw error;
    return refuse(error);
  }
  const survey = surveyMonthDays(month, record.entriesNow(), record.marks);
  const found = new Map<string, string>();
  const absent: string[] = [];
  for (const day of survey.indexed) {
    const path = compactFile(listing, folders, "daily", day);
    if (path === null) absent.push(day);
    else found.set(day, path);
  }
  let adopted: ReadonlyMap<string, AdoptedFile>;
  try {
    adopted = await adoptDayHoles(taking, survey.holes);
  } catch (error) {
    if (!isAdoptionRefusal(error)) throw error;
    return refuse(error);
  }
  for (const [day, held] of adopted) found.set(day, held.path);
  const files = new Map([...found].sort(([left], [right]) => (left < right ? -1 : 1)));
  const gone = survey.holes.filter(day => !adopted.has(day));

  const stop = own === null
    ? await buildMonthFromDays(taking, { month, files, adopted, gone, absent, lost: survey.lost, setAside: survey.setAside })
    : await keepOwnMonthFile(taking, {
        month, own, sources: [...files.values()], adopted, gone,
        lost: uniteStamps(survey.lost, gone), setAside: survey.setAside,
      });
  if (stop !== null) return stop;
  for (const day of daysOfMonth(month)) record.forget("daily", day);
  record.markIndex("daily");
  return null;
}
