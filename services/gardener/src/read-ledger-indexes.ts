/** Which of a ledger's three compact indexes does the shard's commit hold, and does this build read each one? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompactIndex } from "@idhazh/common-contracts";
import { CompactIndexError, parseCompactIndex, regularLedgerPath } from "@idhazh/ledger-file-writer";
import { ManualActionError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import { LEDGER_PERIODS, STATE_DIRNAME, compactIndexPathOf } from "./name-ledger-folders";
import type { LedgerFolders, LedgerPeriod } from "./name-ledger-folders";

/** One index for each period, null when the commit holds none: a ledger no compaction has reached has no index. */
export type LedgerIndexes = Readonly<Record<LedgerPeriod, CompactIndex | null>>;

/**
 * The three indexes of one ledger, each read from the checkout once the listing says the commit holds it. An index
 * the commit lacks is no index, and the days it would have named are read from their raw files. An index the commit
 * holds and this build cannot read - not JSON, stamped with a version it does not read, describing another ledger or
 * period, or a link or a folder where a file belongs - is refused by its path and one closed word. It is never read
 * as absent: its days would then have no source, and a caller that goes on to summarise them would summarise less
 * than the ledger holds, for good. Every path was named in `listing` and fetched before this reads it.
 */
export async function readLedgerIndexes(
  input: { repoRoot: string; listing: FileListing; ledger: string; folders: LedgerFolders },
): Promise<LedgerIndexes> {
  const { repoRoot, listing, ledger, folders } = input;
  const found: Partial<Record<LedgerPeriod, CompactIndex>> = {};
  for (const period of LEDGER_PERIODS) {
    const path = compactIndexPathOf(folders, period);
    if (!listing.holds(path)) continue;
    try {
      const below = path.slice(STATE_DIRNAME.length + 1);
      const absolute = await regularLedgerPath(join(repoRoot, STATE_DIRNAME), below, "file", () => new CompactIndexError("unreadable", "an index is a regular file"));
      found[period] = parseCompactIndex(await readFile(absolute), { ledger, period });
    } catch (failure) {
      if (!(failure instanceof CompactIndexError)) throw failure;
      throw new ManualActionError(`${path} is a compact index this build cannot read (${failure.reason}), so the days it names have no source to be read from`);
    }
  }
  return { daily: found.daily ?? null, monthly: found.monthly ?? null, yearly: found.yearly ?? null };
}
