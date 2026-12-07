/** Reads exactly the requested days of one registered Council input ledger. */
import { resolve } from "node:path";
import { readCouncilRegistry, registerCouncilLedger, resolveCouncilLedger } from "./council-ledger-registration";
import { CouncilDaySchema } from "./read-council-ledger-file";
import type { CouncilLedgerRow, VerifiedCouncilRow } from "./read-council-ledger-file";
import { loadCouncilCompactIndexes, readCouncilCompactSource, readCouncilRawDay, reportCouncilLedgerGap } from "./read-council-ledger-sources";
import { settleCouncilLedgerRows } from "./settle-council-ledger-rows";

export type { CouncilLedgerRow };
export type CouncilLedgerReader = (
  name: string, dates: readonly string[], options?: { rawOnly?: boolean },
) => Promise<{ rows: CouncilLedgerRow[]; complete: boolean }>;

/**
 * Reads the named UTC days in ascending order. Each uses its indexed year,
 * month, or day before raw files. rawOnly bypasses indexes for repaired days.
 * An absent unindexed raw day is quiet; missing or unreadable expected evidence
 * yields complete: false. Initial registry or input errors reject the read.
 */
export function openCouncilLedgerReader(repoRoot: string, configRoot: string, stateRoot?: string): CouncilLedgerReader {
  const state = resolve(repoRoot, stateRoot ?? "state");
  const config = resolve(repoRoot, configRoot);
  let registry: ReturnType<typeof readCouncilRegistry> | undefined;
  return async (name, dates, options) => {
    const spec = resolveCouncilLedger(name);
    const wanted = [...new Set(dates.map(date => CouncilDaySchema.parse(date)))].sort();
    const rows: CouncilLedgerRow[] = [];
    if (!wanted.length) return { rows, complete: true };
    const registration = registerCouncilLedger(await (registry ??= readCouncilRegistry(config)), spec);
    const indexes = options?.rawOnly ? undefined : await loadCouncilCompactIndexes(state, registration);
    let complete = indexes?.complete ?? true;
    const compactDays = new Map<string, Map<string, VerifiedCouncilRow[]>>();
    for (const date of wanted) {
      const source = indexes?.sourceFor(date);
      if (source === undefined) {
        const raw = await readCouncilRawDay(state, registration, spec, date);
        if (!raw.complete) complete = false;
        for (const row of settleCouncilLedgerRows(raw.rows)) rows.push(row);
        continue;
      }
      const { entry } = source;
      if (entry.state === "lost" || entry.lost_days.includes(date)) complete = false;
      if (entry.state !== "packed") continue;
      let byDay = compactDays.get(entry.covers);
      if (byDay === undefined) {
        byDay = new Map();
        compactDays.set(entry.covers, byDay);
        try {
          for (const row of await readCouncilCompactSource(state, registration, spec, source)) {
            const dayRows = byDay.get(row.value.date);
            if (dayRows === undefined) byDay.set(row.value.date, [row]);
            else dayRows.push(row);
          }
        } catch (error) {
          reportCouncilLedgerGap(registration.name, date, error);
          complete = false;
        }
      }
      for (const row of settleCouncilLedgerRows([byDay.get(date) ?? []])) rows.push(row);
    }
    return { rows, complete };
  };
}
