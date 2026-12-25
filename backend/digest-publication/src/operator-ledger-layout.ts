/** Which registry declaration, trusted paths and indexes describe one operator ledger? */
import { CompactIndexSchema, DateStampSchema, compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex, FileEnvelope } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  compactPathSegments, LEDGER_DECLARATIONS, regularLedgerPath,
} from "@idhazh/ledger-file-writer";
import type {
  DoorLedgerDeclaration, LedgerRegistration, StoredLedgerRow,
} from "@idhazh/ledger-file-writer";
import { readFile } from "node:fs/promises";

export type Period = CompactIndex["period"];
export type Row = object;
export type FileRows = Readonly<{
  envelope: FileEnvelope;
  rows: readonly StoredLedgerRow<Row>[];
}>;
export type Declaration = DoorLedgerDeclaration<Row>;

export type OperatorLedgerWarning = Readonly<{
  ledger: string;
  date: string | null;
  path: string;
  kind: "index" | "index-missing" | "raw" | "compact" | "lost" | "settled-cell";
  cell?: string;
}>;
export type OperatorLedgerRead = Readonly<{
  rows: readonly Row[];
  complete: boolean;
  warnings: readonly OperatorLedgerWarning[];
}>;

export const PERIODS = ["yearly", "monthly", "daily"] as const;
const declarations = LEDGER_DECLARATIONS as unknown as Readonly<
  Record<string, Declaration | undefined>
>;

export const ioFailure = (error: unknown) => error instanceof Error && "code" in error
  && typeof error.code === "string" && /^E[A-Z0-9]+$/.test(error.code);
export const missing = (error: unknown) => error instanceof Error && "code" in error
  && error.code === "ENOENT";

export async function regularOptional(
  root: string, path: string, kind: "file" | "directory",
): Promise<string | undefined> {
  try {
    return await regularLedgerPath(
      root, path, kind, () => new Error("ledger path is not a regular entry"),
    );
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

export function realDay(value: string): string {
  const date = DateStampSchema.parse(value);
  const instant = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== date) {
    throw new Error("operator ledger date must be a real UTC day");
  }
  return date;
}

export function relative(parts: readonly (string | number)[]): string {
  return parts.map(String).join("/");
}

export function registryPath(prefix: readonly string[], child: readonly string[]): string {
  return relative(["compact", ...prefix, ...child]);
}

export function rawDayPath(prefix: readonly string[], date: string): string {
  return relative(["raw", ...prefix, date.slice(0, 4), date.slice(5, 7), date.slice(8, 10)]);
}

export function indexPath(prefix: readonly string[], period: Period): string {
  return registryPath(prefix, ["index", `${period}.json`]);
}

export function periodPath(prefix: readonly string[], period: Period, covers: string): string {
  return relative(compactPathSegments(prefix, { period, covers }));
}

export function compactFilePaths(
  prefix: readonly string[], period: Period, covers: string,
): string[] {
  const stem = periodPath(prefix, period, covers).slice(0, -".parquet".length);
  return [`${stem}.parquet`, `${stem}.json`];
}

export function warn(
  warnings: OperatorLedgerWarning[], ledger: string, date: string | null, path: string,
  kind: OperatorLedgerWarning["kind"], cell?: string,
) {
  warnings.push({ ledger, date, path, kind, ...(cell === undefined ? {} : { cell }) });
}

function registrationOf(
  registry: ReturnType<typeof parseLedgerCatalog>, name: string,
): LedgerRegistration {
  const entry = registry.require(name);
  if (entry.grain !== "raw-and-compact") {
    throw new Error(`operator ledger ${name} is not raw-and-compact`);
  }
  const family = registry.families.find(held => held.ledgers.some(ledger => ledger.name === name));
  if (family === undefined) throw new Error(`operator ledger ${name} has no registry family`);
  return {
    name,
    family: family.name,
    grain: entry.grain,
    lifecycle_status: family.lifecycle_status,
    prefix: entry.prefix.split("/"),
  };
}

function declarationOf(name: string): Declaration {
  const declaration = declarations[name];
  if (declaration?.storage !== "door") {
    throw new Error(`operator ledger ${name} is not a declared door ledger`);
  }
  return declaration;
}

export async function prepare(input: {
  stateRoot: string; configRoot: string; ledger: string;
}) {
  const path = await regularLedgerPath(
    input.configRoot, "ledgers.json", "file",
    () => new Error("ledger registry is not a regular file"),
  );
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(path, "utf8")));
  return {
    registration: registrationOf(catalog, input.ledger),
    declaration: declarationOf(input.ledger),
    stateRoot: input.stateRoot,
  };
}

export async function readIndexes(
  stateRoot: string,
  registration: LedgerRegistration,
  date: string | null,
  warnings: OperatorLedgerWarning[],
): Promise<Map<Period, CompactIndex>> {
  const indexes = new Map<Period, CompactIndex>();
  const present = new Set<Period>();
  for (const period of PERIODS) {
    const path = indexPath(registration.prefix, period);
    try {
      const absolute = await regularOptional(stateRoot, path, "file");
      if (absolute === undefined) continue;
      present.add(period);
      const index = CompactIndexSchema.parse(JSON.parse(await readFile(absolute, "utf8")));
      if (index.ledger !== registration.name || index.period !== period) {
        throw new Error("wrong index");
      }
      indexes.set(period, index);
    } catch (error) {
      if (ioFailure(error)) throw error;
      warn(warnings, registration.name, date, path, "index");
    }
  }
  if (indexes.has("daily")) {
    for (const period of ["yearly", "monthly"] as const) {
      if (!present.has(period)) {
        warn(
          warnings, registration.name, date, indexPath(registration.prefix, period),
          "index-missing",
        );
      }
    }
  }
  return indexes;
}

export { compactPeriods };
