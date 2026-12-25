/** Which of a month's days that no entry names have their own file in place, and how is each recorded as packed? */
import { adoptPackedFile, type AdoptedFile } from "./adopt-packed-file";
import type { DayTaking } from "./take-day";

/** Each day's own file is judged from its footer. A refusal throws before any day is recorded. */
export async function adoptDayHoles(taking: DayTaking, days: readonly string[]): Promise<ReadonlyMap<string, AdoptedFile>> {
  const { context, listing, folders, door, declaration } = taking;
  const found = new Map<string, AdoptedFile>();
  for (const day of days) {
    const adopted = await adoptPackedFile({
      repoRoot: context.repo_root, listing, folders, door, declaration, period: "daily", covers: day,
    });
    if (adopted !== null) found.set(day, adopted);
  }
  return found;
}

export function keepAdoptedDays(taking: DayTaking, adopted: ReadonlyMap<string, AdoptedFile>): void {
  const { record, changes } = taking;
  for (const [day, held] of adopted) {
    record.put("daily", held.entry);
    changes.note({ note: "index-rebuilt", subject: day });
  }
  if (adopted.size > 0) record.markIndex("daily");
}
