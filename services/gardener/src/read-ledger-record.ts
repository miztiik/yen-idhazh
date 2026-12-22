/** What do one ledger's three indexes name, and which raw days has the listing seen, when a compaction pass starts? */
import { compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { LedgerRecord } from "./declare-ledger-record";
import type { PeriodEntry } from "./declare-period-entries";
import type { FileListing } from "./list-task-files";
import { INDEX_DIRNAME, LEDGER_PERIODS, compactFolderOf, rawRootOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";
import { readLedgerIndexes } from "./read-ledger-indexes";
import { rawDays } from "./read-named-trees";

// An index names its empty and lost periods apart from its files, and the pass holds both as one entry each.
const entriesOf = (index: CompactIndex | null): ReadonlyMap<string, PeriodEntry> =>
  new Map(index === null ? [] : compactPeriods(index).map(entry => [entry.covers, entry]));

/**
 * The indexes are fetched whole inside the shard's download budget, then read, so indexes too large for what is left
 * raise `OverBudgetError` before anything is downloaded. A wake names no raw folder: each step names the raw folders
 * it reads, so raw days are taken in here only where an earlier task of the shard named some.
 */
export async function readLedgerRecord(
  input: { repoRoot: string; listing: FileListing; ledger: string; folders: LedgerFolders; emit: EmitGardenerEvent },
): Promise<LedgerRecord> {
  const { listing, folders, emit } = input;
  await listing.fetchWithinBudget([`${compactFolderOf(folders)}/${INDEX_DIRNAME}`]);
  const indexes = await readLedgerIndexes(input);
  const record = new LedgerRecord({
    entries: { daily: entriesOf(indexes.daily), monthly: entriesOf(indexes.monthly), yearly: entriesOf(indexes.yearly) },
    indexed: new Set(LEDGER_PERIODS.filter(period => indexes[period] !== null)),
    expiredThrough: indexes.yearly?.expired_through ?? null,
  });
  if (listing.sawAnyOf(rawRootOf(folders))) record.takeRawDays(rawDays(listing, folders, emit));
  return record;
}
