/** Which absent indexes does a compaction pass rebuild from the files of their periods, and which files go into each? */
import type { AdoptedFile } from "./adopt-packed-file";
import type { ChangeSet } from "./declare-change-set";
import type { LedgerRecord } from "./declare-ledger-record";
import type { ServedCompactionPolicy } from "./declare-served-compaction-policy";
import type { TaskContext } from "./declare-task-context";
import { ManualActionError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import { compactFolderOf, compactIndexPathOf, compactRootOf, type LedgerFolders, type LedgerPeriod } from "./name-ledger-folders";
import { pickDays, pickMonths, pickYears } from "./plan-index-rebuild";
import type { LedgerDoor } from "./read-ledger-door";
import { compactFile } from "./read-named-trees";

/** Judges the file sitting at one period's path: its entry, null when there is none, or a refusal. */
export type AdoptPeriodFile = (input: Readonly<{
  repoRoot: string;
  listing: FileListing;
  folders: LedgerFolders;
  door: LedgerDoor;
  period: LedgerPeriod;
  covers: string;
}>) => Promise<AdoptedFile | null>;

export type IndexRebuild = Readonly<{
  context: Pick<TaskContext, "repo_root" | "today" | "operator_range" | "first_ledger_year" | "owned_folders">;
  policy: ServedCompactionPolicy;
  listing: FileListing;
  folders: LedgerFolders;
  door: LedgerDoor;
  adoptFile: AdoptPeriodFile;
  record: LedgerRecord;
  changes: ChangeSet;
}>;

// The folder of each year the periods fall in is named, not each file, so a rebuild names one more folder a year
// however long the history is. The files found are fetched in one call, inside what is left of the shard's budget.
async function adoptPeriods(
  rebuild: IndexRebuild, listing: FileListing, period: LedgerPeriod, covers: readonly string[],
): Promise<FileListing> {
  const { context, folders, door, adoptFile, record, changes } = rebuild;
  const named = await listing.name(covers.map(each => `${compactRootOf(folders, period)}/${each.slice(0, 4)}`));
  const found = covers.flatMap(each => {
    const file = compactFile(named, folders, period, each);
    return file === null ? [] : [{ covers: each, file }];
  });
  await named.fetchWithinBudget([], { beside: found.map(each => each.file) });
  for (const each of found) {
    const adopted = await adoptFile({ repoRoot: context.repo_root, listing: named, folders, door, period, covers: each.covers });
    if (adopted === null) continue;
    record.put(period, adopted.entry);
    changes.note({ note: "index-rebuilt", subject: each.covers });
  }
  if (found.length > 0) record.markIndex(period);
  record.reworkMarks();
  return named;
}

/**
 * Read as empty, a lost index would be written again naming only what this pass packs, and every period packed before
 * would drop out of every read. So each absent index is rebuilt before any step runs, coarsest first, and the marks are
 * worked out again after each, because the next one's periods start where the coarser rebuild left them. A ledger whose
 * compact folder the commit does not hold was never packed, so nothing is read.
 */
export async function rebuildAbsentIndexes(rebuild: IndexRebuild): Promise<FileListing> {
  const { context, policy, folders, record } = rebuild;
  if (!context.owned_folders.includes(compactFolderOf(folders))) {
    // A ledger that expires years writes its indexes from its first pass, so a later absence is a loss.
    if (policy.yearly_prune_enable) record.markIndex("yearly");
    return rebuild.listing;
  }
  const bounds = { policy, today: context.today, firstLedgerYear: context.first_ledger_year };
  let listing = rebuild.listing;
  if (!record.holdsIndex("yearly")) {
    // Which years expired cannot be read back from the files.
    if (policy.yearly_prune_enable) {
      throw new ManualActionError(
        `${compactIndexPathOf(folders, "yearly")} is missing from a packed ledger with yearly_prune_enable; restore it before compaction packs ${policy.ledger}`,
      );
    }
    listing = await adoptPeriods(rebuild, listing, "yearly", pickYears(bounds));
  }
  if (!record.holdsIndex("monthly")) {
    listing = await adoptPeriods(rebuild, listing, "monthly", pickMonths({ ...bounds, marks: record.marks }));
  }
  if (!record.holdsIndex("daily")) {
    const days = pickDays({ ...bounds, marks: record.marks, operatorRange: context.operator_range });
    listing = await adoptPeriods(rebuild, listing, "daily", days);
  }
  return listing;
}
