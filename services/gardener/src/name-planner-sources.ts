/** Which paths does one planner period name and download, and which files does its maintainer read? */
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { LedgerRecord } from "./declare-ledger-record";
import type { FileListing } from "./list-task-files";
import { LEDGER_FILE_FORMATS, compactPathOf, dailyMonthFolderOf, monthlyYearFolderOf } from "./name-ledger-folders";
import type { LedgerFolders, LedgerPeriod } from "./name-ledger-folders";
import { dayFilePathsOf, namePeriodPaths, rawMonthFolderOf } from "./name-period-paths";
import { rawDayFolderOf } from "./name-raw-day-folder";
import { daysOfMonth, monthsOfYear } from "./name-utc-periods";
import type { PeriodFetch } from "./prepare-step-fetch";

export type PlannerPeriodName = Readonly<{ period: LedgerPeriod; covers: string }>;

// The compact periods that can already hold a period: its own where it has a compact file, and every coarser one.
function holdersOf({ period, covers }: PlannerPeriodName): readonly PlannerPeriodName[] {
  const year = { period: "yearly", covers: covers.slice(0, 4) } as const;
  switch (period) {
    case "daily": return [{ period: "monthly", covers: covers.slice(0, 7) }, year];
    case "monthly": return [{ period: "monthly", covers }, year];
    case "yearly": return [year];
  }
}

function holderPathsOf(folders: LedgerFolders, named: PlannerPeriodName): string[] {
  return holdersOf(named).flatMap(holder => LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, holder.period, holder.covers, format)));
}

function daysCoveredBy({ period, covers }: PlannerPeriodName): readonly string[] {
  switch (period) {
    case "daily": return [covers];
    case "monthly": return daysOfMonth(covers);
    case "yearly": return monthsOfYear(covers).flatMap(month => daysOfMonth(month));
  }
}

/** The listing, answering for every file the period can be built from and every compact file that can already hold it. */
export async function namePlannerPeriod(input: Readonly<{
  listing: FileListing; folders: LedgerFolders; record: LedgerRecord; emit: EmitGardenerEvent; named: PlannerPeriodName;
}>): Promise<FileListing> {
  const { listing, folders, record, emit, named } = input;
  const { period, covers } = named;
  const holders = holderPathsOf(folders, named);
  const naming = { listing, folders, record, emit };
  switch (period) {
    case "daily":
      return namePeriodPaths({ ...naming, days: [covers], paths: [...dayFilePathsOf(folders, [covers]), ...holders] });
    case "monthly":
      return namePeriodPaths({ ...naming, months: [covers], paths: [dailyMonthFolderOf(folders, covers), ...holders] });
    case "yearly": {
      const months = monthsOfYear(covers);
      const paths = [...months.map(month => dailyMonthFolderOf(folders, month)), monthlyYearFolderOf(folders, covers), ...holders];
      return namePeriodPaths({ ...naming, months, paths });
    }
  }
}

/** The raw and daily or monthly folders of the period, and whichever compact files already holding it are there. */
export function plannerFetchOf(listing: FileListing, folders: LedgerFolders, named: PlannerPeriodName): PeriodFetch {
  const { period, covers } = named;
  const beside = holderPathsOf(folders, named).filter(path => listing.holds(path));
  if (period === "daily") return { folders: [rawDayFolderOf(folders, covers), dailyMonthFolderOf(folders, covers.slice(0, 7))], beside };
  const months = period === "monthly" ? [covers] : monthsOfYear(covers);
  return {
    folders: [
      ...months.flatMap(month => [rawMonthFolderOf(folders, month), dailyMonthFolderOf(folders, month)]),
      ...(period === "yearly" ? [monthlyYearFolderOf(folders, covers)] : []),
    ],
    beside,
  };
}

/** The day's raw files, its index aside. */
export function plannerRawFilesOf(listing: FileListing, folders: LedgerFolders, day: string): readonly string[] {
  const folder = rawDayFolderOf(folders, day);
  return listing.filesUnder(folder).filter(path => path !== `${folder}/index.json`);
}

/**
 * The raw files of every day the period covers, and for each of those days the files of the coarsest compact period that
 * holds it: a day already packed into a coarser period is read from there.
 */
export function plannerSourcesOf(
  listing: FileListing, folders: LedgerFolders, named: PlannerPeriodName,
): Readonly<{ raw: readonly string[]; compact: readonly string[] }> {
  const raw: string[] = [];
  const compact = new Set<string>();
  for (const day of daysCoveredBy(named)) {
    raw.push(...plannerRawFilesOf(listing, folders, day));
    const levels = [["yearly", day.slice(0, 4)], ["monthly", day.slice(0, 7)], ["daily", day]] as const;
    for (const [period, covers] of levels) {
      const held = LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, period, covers, format)).filter(path => listing.holds(path));
      if (held.length === 0) continue;
      for (const path of held) compact.add(path);
      break;
    }
  }
  return { raw, compact: [...compact] };
}
