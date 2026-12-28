/** Which settled native rows do the operator's named UTC days contain? */
import { StoredLedgerFileRefused } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, StoredLedgerRow } from "@idhazh/ledger-file-writer";
import {
  compactFilePaths, compactPeriods, indexPath, ioFailure, PERIODS, prepare, readIndexes, realDay,
  regularOptional, warn, periodPath,
} from "./operator-ledger-layout";
import type {
  Declaration, OperatorLedgerRead, OperatorLedgerWarning, Period, Row,
} from "./operator-ledger-layout";
import { readAdmittedFile, settle } from "./read-operator-ledger-file";
import { readRawDay } from "./read-operator-ledger-raw";

async function readCompactDay(
  stateRoot: string,
  registration: LedgerRegistration,
  declaration: Declaration,
  period: Period,
  covers: string,
  date: string,
  warnings: OperatorLedgerWarning[],
  cache: CompactReadCache,
): Promise<StoredLedgerRow<Row>[]> {
  const read = await readCompactPeriodOnce(
    stateRoot, registration, declaration, period, covers, cache,
  );
  if (read.kind !== "admitted") {
    warn(warnings, registration.name, date, read.path, "compact");
    return [];
  }
  return settle(
    [[...read.file.rows].filter(held => held.identity.covers === date)],
    declaration,
    (_kind, cell) => warn(
      warnings, registration.name, date, read.path, "settled-cell", cell,
    ),
  );
}

export type CompactRead = Readonly<
  | { kind: "admitted"; path: string; file: Awaited<ReturnType<typeof readAdmittedFile>> }
  | { kind: "missing" | "refused"; path: string }
>;
export type CompactReadCache = Map<string, Promise<CompactRead>>;

export async function readCompactPeriodOnce(
  stateRoot: string,
  registration: LedgerRegistration,
  declaration: Declaration,
  period: Period,
  covers: string,
  cache: CompactReadCache,
): Promise<CompactRead> {
  const key = periodPath(registration.prefix, period, covers);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const pending = (async (): Promise<CompactRead> => {
    for (const path of compactFilePaths(registration.prefix, period, covers)) {
      try {
        if (await regularOptional(stateRoot, path, "file") === undefined) continue;
        const file = await readAdmittedFile(stateRoot, path, registration, declaration);
        if (
          file.envelope.ledger !== registration.name || file.envelope.tier !== "compact"
          || file.envelope.period !== period || file.envelope.covers !== covers
        ) {
          throw new StoredLedgerFileRefused("location-mismatch", path);
        }
        return { kind: "admitted", path, file };
      } catch (error) {
        if (!(error instanceof StoredLedgerFileRefused) && ioFailure(error)) throw error;
        return { kind: "refused", path };
      }
    }
    return { kind: "missing", path: key };
  })();
  cache.set(key, pending);
  return pending;
}

export async function readOperatorLedgerDays(input: Readonly<{
  stateRoot: string;
  configRoot: string;
  ledger: string;
  dates: readonly string[];
  packedOnly?: boolean;
}>): Promise<OperatorLedgerRead> {
  const dates = [...new Set(input.dates.map(realDay))].sort();
  const { stateRoot, registration, declaration } = await prepare(input);
  if (dates.length === 0) return { rows: [], complete: true, warnings: [] };
  const warnings: OperatorLedgerWarning[] = [];
  const compactReads: CompactReadCache = new Map();
  const indexes = await readIndexes(stateRoot, registration, dates[0]!, warnings);
  const rows: StoredLedgerRow<Row>[] = [];
  for (const date of dates) {
    let found: { period: Period; entry: ReturnType<typeof compactPeriods>[number] } | undefined;
    for (const period of PERIODS) {
      const covers = period === "yearly" ? date.slice(0, 4)
        : period === "monthly" ? date.slice(0, 7) : date;
      const index = indexes.get(period);
      const entry = index === undefined
        ? undefined : compactPeriods(index).find(held => held.covers === covers);
      if (entry !== undefined) {
        found = { period, entry };
        break;
      }
    }
    if (found === undefined) {
      if (!input.packedOnly) {
        rows.push(...await readRawDay(stateRoot, registration, declaration, date, warnings));
      }
      continue;
    }
    if (found.entry.state === "lost" || found.entry.lost_days.includes(date)) {
      warn(warnings, registration.name, date, indexPath(registration.prefix, found.period), "lost");
      continue;
    }
    if (found.entry.state !== "packed") continue;
    rows.push(...await readCompactDay(
      stateRoot, registration, declaration, found.period, found.entry.covers, date, warnings,
      compactReads,
    ));
  }
  return {
    rows: rows.map(held => held.row),
    complete: warnings.every(warning => warning.kind === "settled-cell"),
    warnings,
  };
}
