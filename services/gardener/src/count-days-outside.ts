/** How many UTC days outside a range do a ledger's compact indexes say hold rows? */
import type { CompactIndex } from "@idhazh/common-contracts";
import type { LedgerPeriod } from "./name-ledger-folders";
import { daysOfMonth, monthsOfYear } from "./name-utc-periods";

const DAYS_OF: Readonly<Record<LedgerPeriod, (covers: string) => readonly string[]>> = {
  daily: covers => [covers],
  monthly: daysOfMonth,
  yearly: covers => monthsOfYear(covers).flatMap(daysOfMonth),
};

/** A day counts once however many periods list it; an entry counting no row holds no day. */
export function countDaysOutside(
  indexes: Iterable<Readonly<{ index: CompactIndex }>>, since: string, until: string,
): number {
  const outside = new Set<string>();
  for (const { index } of indexes) {
    for (const entry of index.entries) {
      if (entry.rows === 0) continue;
      for (const day of DAYS_OF[index.period](entry.covers)) {
        if (day < since || day > until) outside.add(day);
      }
    }
  }
  return outside.size;
}
