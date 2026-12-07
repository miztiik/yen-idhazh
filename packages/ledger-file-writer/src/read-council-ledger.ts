/** Reads exactly the requested days of one registered Council input ledger. */
import { RunIdSchema } from "@idhazh/common-contracts";
import { resolve } from "node:path";
import { z } from "zod";
import { localCouncilLedgerSource } from "./council-ledger-source";
import type { CouncilLedgerSource } from "./council-ledger-source";
import { readCouncilRegistry, registerCouncilLedger, resolveCouncilLedger } from "./council-ledger-registration";
import { CouncilDaySchema } from "./read-council-ledger-file";
import type { CouncilLedgerRow, VerifiedCouncilRow } from "./read-council-ledger-file";
import { loadCouncilCompactIndexes, readCouncilCompactSource, readCouncilRawDay, reportCouncilLedgerGap } from "./read-council-ledger-sources";
import { settleCouncilLedgerRows } from "./settle-council-ledger-rows";

export type { CouncilLedgerRow };
const AttemptSchema = z.strictObject({ date: CouncilDaySchema, run_id: RunIdSchema, attempt: z.int().positive() });
type Attempt = z.infer<typeof AttemptSchema>;
type ReaderOptions = { rawOnly?: boolean; packedOnly?: boolean; exactAttempts?: readonly Attempt[] };
export type CouncilLedgerReader = (
  name: string, dates: readonly string[], options?: ReaderOptions,
) => Promise<{ rows: CouncilLedgerRow[]; complete: boolean }>;
const attemptKey = (row: Attempt) => `${row.run_id}/${row.attempt}`;

/**
 * Reads the named UTC days in ascending order. Each uses its indexed year,
 * month, or day before raw files. rawOnly bypasses indexes for repaired days.
 * An absent unindexed raw day is quiet; missing or unreadable expected evidence
 * yields complete: false. Initial registry or input errors reject the read.
 */
export function openCouncilLedgerReader(repoRoot: string, configRoot: string, stateRoot?: string | CouncilLedgerSource): CouncilLedgerReader {
  const state = typeof stateRoot === "object" ? stateRoot : localCouncilLedgerSource(resolve(repoRoot, stateRoot ?? "state"));
  const config = resolve(repoRoot, configRoot);
  let registry: ReturnType<typeof readCouncilRegistry> | undefined;
  return async (name, dates, options) => {
    const spec = resolveCouncilLedger(name);
    const wanted = [...new Set(dates.map(date => CouncilDaySchema.parse(date)))].sort();
    const rows: CouncilLedgerRow[] = [];
    if (!wanted.length) return { rows, complete: true };
    const registration = registerCouncilLedger(await (registry ??= readCouncilRegistry(config)), spec);
    const exact = options?.exactAttempts?.map(held => AttemptSchema.parse(held));
    if (exact?.some(held => !wanted.includes(held.date)) || options?.rawOnly && options.packedOnly
      || exact !== undefined && (options?.rawOnly || options?.packedOnly)) {
      throw new Error("Council ledger read has contradictory or undeclared inputs");
    }
    let indexes: ReturnType<typeof loadCouncilCompactIndexes> | undefined;
    let complete = true;
    const compactDays = new Map<string, Map<string, VerifiedCouncilRow[]>>();
    for (const date of wanted) {
      const remaining = exact === undefined ? undefined : new Set(exact.filter(held => held.date === date).map(attemptKey));
      async function readRaw() {
        const input = await readCouncilRawDay(state, registration, spec, date);
        if (!input.complete) complete = false;
        return input.rows;
      }
      if (remaining !== undefined) {
        if (!remaining.size) continue;
        const raw = await readRaw();
        for (const key of remaining) {
          const matched = raw.map(file => file.filter(row => attemptKey(row.value) === key)).filter(file => file.length !== 0);
          if (matched.length !== 0) {
            rows.push(...settleCouncilLedgerRows(matched));
            remaining.delete(key);
          }
        }
        if (!remaining.size) continue;
      }
      if (options?.rawOnly) {
        rows.push(...settleCouncilLedgerRows(await readRaw()));
        continue;
      }
      const loaded = await (indexes ??= loadCouncilCompactIndexes(state, registration));
      if (!loaded.complete) complete = false;
      const source = loaded.sourceFor(date);
      if (source === undefined) {
        if (remaining === undefined && !options?.packedOnly) rows.push(...settleCouncilLedgerRows(await readRaw()));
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
          reportCouncilLedgerGap(state, registration.name, date, error);
          complete = false;
        }
      }
      for (const row of settleCouncilLedgerRows([byDay.get(date) ?? []])) {
        if (remaining === undefined || remaining.has(attemptKey(row))) rows.push(row);
      }
    }
    return { rows, complete };
  };
}
