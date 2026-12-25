/** Which paths does a compaction step name before it reads, and which raw days does the pass take in from them? */
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { LedgerRecord } from "./declare-ledger-record";
import type { FileListing } from "./list-task-files";
import { LEDGER_FILE_FORMATS, compactPathOf, rawRootOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";
import { rawDayFolderOf } from "./name-raw-day-folder";
import { rawDays } from "./read-named-trees";

/** `state/raw/<ledger>/YYYY/MM`, repository-relative and POSIX. */
export const rawMonthFolderOf = (folders: LedgerFolders, month: string): string => `${rawRootOf(folders)}/${month.slice(0, 4)}/${month.slice(5, 7)}`;

/** The day files of these days, whichever format wrote them: what a step names to see whether a day is packed. */
export function dayFilePathsOf(folders: LedgerFolders, days: readonly string[]): string[] {
  return days.flatMap(day => LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, "daily", day, format)));
}

/**
 * The listing, answering also for these paths and for the raw folders of these months and days, all listed from the
 * commit in one call. Only a raw folder no step had named is read for its days: one named before was read then, so a
 * day an earlier step emptied does not come back. A day is taken in when its folder holds any file at all.
 */
export async function namePeriodPaths(input: {
  listing: FileListing;
  folders: LedgerFolders;
  record: LedgerRecord;
  emit: EmitGardenerEvent;
  paths?: readonly string[];
  months?: readonly string[];
  days?: readonly string[];
}): Promise<FileListing> {
  const { listing, folders, record, emit, paths = [], months = [], days = [] } = input;
  const freshMonths = months.filter(month => !listing.answersFor(rawMonthFolderOf(folders, month)));
  const freshDays = days.filter(day => !listing.answersFor(rawDayFolderOf(folders, day)));
  const named = await listing.name([
    ...months.map(month => rawMonthFolderOf(folders, month)),
    ...days.map(day => rawDayFolderOf(folders, day)),
    ...paths,
  ]);
  record.takeRawDays([...new Set([
    ...rawDays(named, folders, emit, { months: freshMonths }),
    ...freshDays.filter(day => named.filesUnder(rawDayFolderOf(folders, day)).length > 0),
  ])]);
  return named;
}
