/** Which admitted raw files belong to one registered ledger day or history? */
import { StoredLedgerFileRefused } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, StoredLedgerRow } from "@idhazh/ledger-file-writer";
import { readdir } from "node:fs/promises";
import {
  ioFailure, rawDayPath, realDay, regularOptional, relative, warn,
} from "./operator-ledger-layout";
import type {
  Declaration, FileRows, OperatorLedgerWarning, Row,
} from "./operator-ledger-layout";
import { orderedRaw, readAdmittedFile, settle } from "./read-operator-ledger-file";

async function readRawDayFiles(
  stateRoot: string,
  registration: LedgerRegistration,
  declaration: Declaration,
  date: string,
  warnings: OperatorLedgerWarning[],
): Promise<FileRows[]> {
  const directory = rawDayPath(registration.prefix, date);
  let absolute: string;
  try {
    const found = await regularOptional(stateRoot, directory, "directory");
    if (found === undefined) return [];
    absolute = found;
  } catch (error) {
    if (ioFailure(error)) throw error;
    warn(warnings, registration.name, date, directory, "raw");
    return [];
  }
  const files: FileRows[] = [];
  for (const member of (await readdir(absolute)).sort()) {
    const path = `${directory}/${member}`;
    try {
      const regular = await regularOptional(stateRoot, path, "file");
      if (regular === undefined) throw new Error("missing member");
      const file = await readAdmittedFile(stateRoot, path, registration, declaration);
      if (
        file.envelope.tier !== "raw" || file.envelope.ledger !== registration.name
        || file.envelope.covers !== date
      ) {
        throw new StoredLedgerFileRefused("location-mismatch", path);
      }
      files.push(file);
    } catch (error) {
      if (!(error instanceof StoredLedgerFileRefused) && ioFailure(error)) throw error;
      warn(warnings, registration.name, date, path, "raw");
    }
  }
  return orderedRaw(files);
}

export async function readRawDay(
  stateRoot: string,
  registration: LedgerRegistration,
  declaration: Declaration,
  date: string,
  warnings: OperatorLedgerWarning[],
): Promise<StoredLedgerRow<Row>[]> {
  const files = await readRawDayFiles(
    stateRoot, registration, declaration, date, warnings,
  );
  return settle(
    files.map(file => file.rows), declaration,
    (_kind, cell) => warn(
      warnings, registration.name, date, rawDayPath(registration.prefix, date),
      "settled-cell", cell,
    ),
  );
}

export async function readRawFilesForDay(
  stateRoot: string,
  registration: LedgerRegistration,
  declaration: Declaration,
  date: string,
  warnings: OperatorLedgerWarning[],
): Promise<(readonly StoredLedgerRow<Row>[])[]> {
  const files = await readRawDayFiles(
    stateRoot, registration, declaration, date, warnings,
  );
  return files.map(file => file.rows);
}

export async function readRawDays(
  stateRoot: string, registration: LedgerRegistration, warnings: OperatorLedgerWarning[],
): Promise<string[]> {
  const root = relative(["raw", ...registration.prefix]);
  let absolute: string;
  try {
    const found = await regularOptional(stateRoot, root, "directory");
    if (found === undefined) return [];
    absolute = found;
  } catch (error) {
    if (ioFailure(error)) throw error;
    warn(warnings, registration.name, null, root, "raw");
    return [];
  }
  const days: string[] = [];
  for (const year of (await readdir(absolute, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name))) {
    if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) {
      warn(warnings, registration.name, null, root, "raw");
      continue;
    }
    const yearPath = `${root}/${year.name}`;
    const yearAbsolute = await regularOptional(stateRoot, yearPath, "directory");
    if (yearAbsolute === undefined) continue;
    for (const month of (await readdir(yearAbsolute, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name))) {
      if (!month.isDirectory() || !/^\d{2}$/.test(month.name)) {
        warn(warnings, registration.name, null, yearPath, "raw");
        continue;
      }
      const monthPath = `${yearPath}/${month.name}`;
      const monthAbsolute = await regularOptional(stateRoot, monthPath, "directory");
      if (monthAbsolute === undefined) continue;
      for (const day of (await readdir(monthAbsolute, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name))) {
        if (!day.isDirectory() || !/^\d{2}$/.test(day.name)) {
          warn(warnings, registration.name, null, monthPath, "raw");
          continue;
        }
        const date = `${year.name}-${month.name}-${day.name}`;
        try {
          realDay(date);
        } catch {
          warn(warnings, registration.name, date, `${monthPath}/${day.name}`, "raw");
          continue;
        }
        const directory = `${monthPath}/${day.name}`;
        const dayAbsolute = await regularOptional(stateRoot, directory, "directory");
        if (dayAbsolute === undefined) {
          warn(warnings, registration.name, date, directory, "raw");
          continue;
        }
        if ((await readdir(dayAbsolute)).length !== 0) days.push(date);
      }
    }
  }
  return days;
}
