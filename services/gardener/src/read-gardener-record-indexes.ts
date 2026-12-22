/** Which of the Gardener record's three compact indexes can this build read, as the shard's commit holds them? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompactIndex } from "@idhazh/common-contracts";
import { CompactIndexError, parseCompactIndex, regularLedgerPath } from "@idhazh/ledger-file-writer";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { GARDENER_LEDGER } from "./declare-gardener-record";
import type { GardenerRecord } from "./declare-gardener-record";
import { STATE_DIRNAME, compactIndexPathOf } from "./name-ledger-folders";
import type { LedgerPeriod } from "./name-ledger-folders";
import type { FileListing } from "./list-task-files";

/** One index for each period, each null when the commit holds none or this build cannot read it. */
export type RecordIndexes = Readonly<Record<LedgerPeriod, CompactIndex | null>>;

const PERIODS: readonly LedgerPeriod[] = ["daily", "monthly", "yearly"];

/**
 * The three indexes, each read as absent when it is not there, cannot be parsed, is stamped with a version this
 * build does not read, or describes another ledger or period: the file is said once as skipped and the read goes
 * on without it, so a damaged index costs the days it served and never the task. Every path was named in `listing`
 * and fetched before this reads it, and a link or a folder where a file belongs is refused as a damaged one.
 */
export async function readGardenerRecordIndexes(
  input: { repoRoot: string; listing: FileListing; record: GardenerRecord; emit: EmitGardenerEvent },
): Promise<RecordIndexes> {
  const found: Partial<Record<LedgerPeriod, CompactIndex | null>> = {};
  for (const period of PERIODS) {
    const path = compactIndexPathOf(input.record.folders, period);
    found[period] = null;
    if (!input.listing.holds(path)) continue;
    try {
      const below = path.slice(STATE_DIRNAME.length + 1);
      const absolute = await regularLedgerPath(join(input.repoRoot, STATE_DIRNAME), below, "file", () => new CompactIndexError("unreadable", "an index is a regular file"));
      found[period] = parseCompactIndex(await readFile(absolute), { ledger: GARDENER_LEDGER, period });
    } catch (failure) {
      if (!(failure instanceof CompactIndexError)) throw failure;
      input.emit("RawFileSkipped", { severity: "warning", path });
    }
  }
  return { daily: found.daily ?? null, monthly: found.monthly ?? null, yearly: found.yearly ?? null };
}
