/** What does one entry of a compact index hold, and how does a pass hold the three indexes' entries while it decides? */
import type { CompactIndex } from "@idhazh/common-contracts";
import type { LedgerPeriod } from "./name-ledger-folders";

// A period a compaction packed or looked at: its file's rows and bytes (none for an empty or lost period, which has no
// file), the days it lost and the files set aside while it was packed. Never edited in place: a step puts a new entry.
export type PeriodEntry = CompactIndex["entries"][number];

// Each index's entries, by what each covers.
export type PeriodEntries = Readonly<Record<LedgerPeriod, ReadonlyMap<string, PeriodEntry>>>;
