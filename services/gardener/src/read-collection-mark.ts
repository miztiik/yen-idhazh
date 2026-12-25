/** Through which UTC day has a collection task's walk handled every member, by its own record? */
import type { CollectionTaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { declareGardenerRecord } from "./declare-gardener-record";
import type { TaskContext } from "./declare-task-context";
import { LEDGER_FILE_FORMATS, compactIndexPathsOf, compactPathOf } from "./name-ledger-folders";
import type { LedgerPeriod } from "./name-ledger-folders";
import { addUtcDays } from "./name-utc-periods";
import { createGardenerRecordReader, rawDayFolderOf } from "./read-gardener-record-day";
import { readGardenerRecordIndexes } from "./read-gardener-record-indexes";

// A task that walks its collection a day at a time writes the newest day it handled whole on its row of the
// Gardener's record, as `handled_through`. Its next pass reads that day back here and starts the day after.
// Nothing else is read: the record over the last `mark_lookback_days` UTC days, today included.
//
// Every path the read may need is named in the task's listing before it is fetched: the three indexes, each day's
// raw folder, and the day, month and year files that could hold one of those days. They are named, fetched, then
// read, so the read is those days and no more, and it is the same read on a runner, whose checkout holds no record
// until it is fetched, as on a developer's machine.
//
// Only a row from a pass with the same `dry_run` counts: a dry run handles a day by reporting or counting it, which
// deletes nothing, so its mark says nothing about what a live pass has deleted. A row that carries no mark is
// passed over: its task failed before its walk began. Of the rest the latest day wins, because a day stays true
// once it is written: whichever pass wrote it, every member up to it was handled.

/** The latest day this task's own rows say a pass with its `dry_run` handled through, or null when no row in reach says one. */
export async function readCollectionMark(
  context: TaskContext, policy: CollectionTaskPolicy, edge: { catalog: LedgerCatalog; emit: EmitGardenerEvent },
): Promise<string | null> {
  const record = declareGardenerRecord(edge.catalog);
  const days = Array.from({ length: policy.mark_lookback_days }, (_unused, back) => addUtcDays(context.today, -back)).sort();
  const months = [...new Set(days.map(day => day.slice(0, 7)))];
  const years = [...new Set(days.map(day => day.slice(0, 4)))];
  const covering: (readonly [LedgerPeriod, string])[] = [
    ...days.map(day => ["daily", day] as const), ...months.map(month => ["monthly", month] as const), ...years.map(year => ["yearly", year] as const),
  ];
  const dayFolders = days.map(day => rawDayFolderOf(record, day));
  const packed = covering.flatMap(([period, covers]) => LEDGER_FILE_FORMATS.map(format => compactPathOf(record.folders, period, covers, format)));
  const indexes = compactIndexPathsOf(record.folders);

  const listing = await context.listing.name([...indexes, ...dayFolders, ...packed]);
  await listing.fetch(dayFolders, { beside: [...indexes, ...packed].filter(path => listing.holds(path)) });
  const readDay = createGardenerRecordReader({
    repoRoot: context.repo_root, listing, record, emit: edge.emit,
    indexes: await readGardenerRecordIndexes({ repoRoot: context.repo_root, listing, record, emit: edge.emit }),
  });

  let mark: string | null = null;
  for (const day of days) {
    for (const row of await readDay(day)) {
      if (row.task !== policy.collection || row.dry_run !== policy.dry_run || row.handled_through === null) continue;
      if (mark === null || row.handled_through > mark) mark = row.handled_through;
    }
  }
  return mark;
}
