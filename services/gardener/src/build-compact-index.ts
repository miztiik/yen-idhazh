/** Which entries does an index list as files and which as coverage, so that it says every period a compaction packed or looked at? */
import { COMPACT_INDEX_VERSION, CompactIndexSchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import type { PeriodEntry } from "./declare-period-entries";
import { TaskInputError } from "./declare-task-errors";
import type { LedgerPeriod } from "./name-ledger-folders";

export type BuildCompactIndexInput = Readonly<{
  ledger: CompactIndex["ledger"];
  period: LedgerPeriod;
  // Every period the index records, oldest first. A period has a file only when it is `packed`.
  entries: readonly PeriodEntry[];
  // The newest UTC year the expiry deleted, for a yearly index; null elsewhere and before any year expired.
  expiredThrough: string | null;
}>;

/**
 * The current wire index for these entries: each `packed` one in `entries`, and each `empty` or `lost` one in `coverage`
 * with its lost days and the files set aside, and with no rows, bytes or digest, because it has no file. An entry that
 * names no file and still carries file facts is refused, and the contract refuses an index whose periods do not ascend
 * once each at the period's own grain.
 */
export function buildCompactIndex(input: BuildCompactIndexInput): CompactIndex {
  const { ledger, period, expiredThrough } = input;
  const entries: PeriodEntry[] = [];
  const coverage: { covers: string; state: "empty" | "lost"; lost_days: string[]; set_aside: number }[] = [];
  for (const entry of input.entries) {
    if (entry.state === "packed") {
      entries.push(entry);
    } else if (entry.rows !== 0 || entry.bytes !== 0 || (entry.file_sha256 ?? null) !== null) {
      throw new TaskInputError(`${ledger} ${entry.covers}: a no-file period has file metadata`);
    } else {
      coverage.push({ covers: entry.covers, state: entry.state, lost_days: [...entry.lost_days], set_aside: entry.set_aside });
    }
  }
  return CompactIndexSchema.parse({ version: COMPACT_INDEX_VERSION, ledger, period, entries, coverage, expired_through: expiredThrough });
}
