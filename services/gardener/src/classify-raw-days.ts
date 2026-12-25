/** Which raw days at or below the daily mark re-open a closed month, are taken again, or are refused because no month holds them? */
import type { PeriodMarks } from "./work-out-marks";

export type RawDayClasses = Readonly<{
  // The closed months a raw file landed in after the month closed, each once, in the order the days were met.
  reopen: readonly string[];
  // The days no month can take back: the month never closed, was dropped or sits in a packed year, so its files wait for a person.
  refused: readonly string[];
  // The packed days, or days of a month not yet closed, that raw files landed in again.
  again: readonly string[];
}>;

export type ClassifyRawDaysInput = Readonly<{
  // Every UTC day with a raw folder the pass has named, oldest first.
  rawDays: readonly string[];
  marks: PeriodMarks;
  monthlyEntries: ReadonlySet<string>;
  yearlyEntries: ReadonlySet<string>;
}>;

/**
 * A raw day above the daily mark is a new day, which the choice names, so it is not sorted here. One in a month the
 * monthly index names, outside a packed year, re-opens that month. One in a month the monthly mark is past that no
 * entry takes back is refused, and any other is taken again. A month re-opens once however many days landed in it.
 */
export function classifyRawDays(input: ClassifyRawDaysInput): RawDayClasses {
  const { rawDays, marks, monthlyEntries, yearlyEntries } = input;
  const reopen: string[] = [];
  const refused: string[] = [];
  const again: string[] = [];
  for (const day of rawDays) {
    if (marks.daily === null || day > marks.daily) continue;
    const month = day.slice(0, 7);
    if (monthlyEntries.has(month) && !yearlyEntries.has(month.slice(0, 4))) {
      if (!reopen.includes(month)) reopen.push(month);
    } else if (marks.monthly !== null && month <= marks.monthly) {
      refused.push(day);
    } else {
      again.push(day);
    }
  }
  return { reopen, refused, again };
}
