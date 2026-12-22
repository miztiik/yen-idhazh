/** May a year's own file, which no entry names, stand as the year, and what becomes of its months? */
import type { AdoptedFile } from "./adopt-packed-file";
import type { Stop } from "./declare-compaction-stop";
import type { PeriodEntry } from "./declare-period-entries";
import { monthsOfYear } from "./name-utc-periods";
import { compactFile } from "./read-named-trees";
import { refusePeriod } from "./refuse-period";
import type { DayTaking } from "./take-day";
import { uniteStamps } from "./unite-period-stamps";

/** The year takes its months' lost days and set-aside counts, and their files go by name. A stop refuses the year. */
export function keepOwnYearFile(taking: DayTaking, year: string, own: AdoptedFile): Stop | null {
  const { policy, listing, folders, declaration, record, changes, emit } = taking;
  // A ledger whose files may never be set aside keeps no file that no index names: a person restores the index.
  if (declaration.unreadable === "refuse") {
    return refusePeriod(emit, policy.ledger, { step: "pack-years", period: year, fault: "manual-action" });
  }
  const months = monthsOfYear(year);
  const held: PeriodEntry[] = months.flatMap(month => record.entry("monthly", month) ?? []);
  record.put("yearly", {
    ...own.entry,
    lost_days: uniteStamps(...held.map(entry => entry.lost_days)),
    set_aside: held.reduce((sum, entry) => sum + entry.set_aside, 0),
  });
  changes.note({ note: "index-rebuilt", subject: year });
  record.markIndex("yearly");
  for (const month of months) {
    const path = compactFile(listing, folders, "monthly", month);
    if (path !== null) changes.delete(path, listing.sizeOf(path));
    record.forget("monthly", month);
  }
  record.markIndex("monthly");
  return null;
}
