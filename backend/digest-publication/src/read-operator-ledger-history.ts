/** Which rows remain after this operator ledger's retained history settles? */
import { StoredLedgerFileRefused } from "@idhazh/ledger-file-writer";
import type { StoredLedgerRow } from "@idhazh/ledger-file-writer";
import {
  compactFilePaths, compactPeriods, indexPath, ioFailure, periodPath, prepare, readIndexes,
  regularOptional, warn,
} from "./operator-ledger-layout";
import type {
  OperatorLedgerRead, OperatorLedgerWarning, Period, Row,
} from "./operator-ledger-layout";
import { readAdmittedFile, settle } from "./read-operator-ledger-file";
import { readRawDays, readRawFilesForDay } from "./read-operator-ledger-raw";

export async function readOperatorLedgerHistory(input: Readonly<{
  stateRoot: string; configRoot: string; ledger: string;
}>): Promise<OperatorLedgerRead> {
  const { stateRoot, registration, declaration } = await prepare(input);
  const warnings: OperatorLedgerWarning[] = [];
  const indexes = await readIndexes(stateRoot, registration, null, warnings);
  const years = indexes.get("yearly") === undefined
    ? [] : compactPeriods(indexes.get("yearly")!);
  const months = indexes.get("monthly") === undefined
    ? [] : compactPeriods(indexes.get("monthly")!);
  const days = indexes.get("daily") === undefined
    ? [] : compactPeriods(indexes.get("daily")!);
  const yearCovers = new Set(years.map(entry => entry.covers));
  const monthCovers = new Set(months.map(entry => entry.covers));
  const dayCovers = new Set(days.map(entry => entry.covers));
  const sources: {
    covers: string;
    period: Period;
    entry: ReturnType<typeof compactPeriods>[number];
  }[] = [];
  for (const [period, entries] of [
    ["yearly", years], ["monthly", months], ["daily", days],
  ] as const) {
    for (const entry of entries) {
      const covered = period === "yearly" ? false
        : period === "monthly" ? yearCovers.has(entry.covers.slice(0, 4))
          : yearCovers.has(entry.covers.slice(0, 4))
            || monthCovers.has(entry.covers.slice(0, 7));
      if (!covered) sources.push({ covers: entry.covers, period, entry });
    }
  }
  const raw = (await readRawDays(stateRoot, registration, warnings)).filter(date =>
    !yearCovers.has(date.slice(0, 4))
    && !monthCovers.has(date.slice(0, 7))
    && !dayCovers.has(date));
  sources.sort((left, right) => left.covers.localeCompare(right.covers));
  const files: { covers: string; rows: readonly StoredLedgerRow<Row>[] }[] = [];
  for (const source of sources) {
    if (source.entry.state === "lost" || source.entry.lost_days.length !== 0) {
      const lost = source.entry.state === "lost"
        ? [source.entry.covers] : source.entry.lost_days;
      for (const date of lost) {
        warn(
          warnings, registration.name, date, indexPath(registration.prefix, source.period), "lost",
        );
      }
    }
    if (source.entry.state !== "packed") continue;
    let found: Awaited<ReturnType<typeof readAdmittedFile>> | undefined;
    let refusedPath = false;
    for (const path of compactFilePaths(registration.prefix, source.period, source.covers)) {
      try {
        if (await regularOptional(stateRoot, path, "file") === undefined) continue;
        found = await readAdmittedFile(stateRoot, path, registration, declaration);
        if (
          found.envelope.tier !== "compact" || found.envelope.period !== source.period
          || found.envelope.covers !== source.covers
        ) {
          throw new StoredLedgerFileRefused("location-mismatch", path);
        }
        break;
      } catch (error) {
        if (!(error instanceof StoredLedgerFileRefused) && ioFailure(error)) throw error;
        warn(warnings, registration.name, null, path, "compact");
        refusedPath = true;
        found = undefined;
        break;
      }
    }
    if (found === undefined) {
      if (!refusedPath) {
        warn(
          warnings, registration.name, null,
          periodPath(registration.prefix, source.period, source.covers), "compact",
        );
      }
      continue;
    }
    files.push({ covers: source.covers, rows: found.rows });
  }
  for (const date of raw) {
    files.push(...(await readRawFilesForDay(
      stateRoot, registration, declaration, date, warnings,
    )).map(rows => ({ covers: date, rows })));
  }
  files.sort((left, right) => left.covers.localeCompare(right.covers));
  const settled = settle(
    files.map(file => file.rows), declaration,
    (_kind, cell) => warn(warnings, registration.name, null, "ledger", "settled-cell", cell),
  );
  return {
    rows: settled.map(held => held.row),
    complete: warnings.every(warning => warning.kind === "settled-cell"),
    warnings,
  };
}
