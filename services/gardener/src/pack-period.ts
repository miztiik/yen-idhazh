/** What does the ledger writer answer for one period, once every member it cannot read is taken out of the names it is given? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GardenerFault, WriterIdentity } from "@idhazh/common-contracts";
import {
  StoredLedgerFileRefused, inspectStoredLedgerFile, maintainLedgerPeriod, newestStampOf,
  type DoorLedgerDeclaration, type PeriodMaintenanceResult, type PeriodRefusal, type StoredLedgerFileRefusal,
} from "@idhazh/ledger-file-writer";
import { STATE_DIRNAME, type LedgerPeriod } from "./name-ledger-folders";
import { faultOfRefusal, type KeptUnreadable } from "./name-refusal-fault";
import type { LedgerDoor } from "./read-ledger-door";

export type PackedResult = Extract<PeriodMaintenanceResult, { status: "written" | "empty" }>;

export type PeriodPack =
  // `result` is null when no raw file was left to pack, and `carried` says raw files wait for a later wake.
  | Readonly<{ status: "packed"; result: PackedResult | null; unreadable: readonly string[]; carried: boolean }>
  // `read` names the raw files the refused pack had taken up.
  | Readonly<{ status: "refused"; fault: GardenerFault; reason: PeriodRefusal; read: readonly string[] }>;

export type PackPeriodInput<Row extends object> = Readonly<{
  repoRoot: string;
  door: LedgerDoor;
  declaration: DoorLedgerDeclaration<Row>;
  period: LedgerPeriod;
  covers: string;
  raw: readonly string[];
  existing: string | null;
  writer: WriterIdentity;
  stagingRoot: string;
  maxRawFiles: number;
}>;

export async function packPeriod<Row extends object>(input: PackPeriodInput<Row>): Promise<PeriodPack> {
  const { repoRoot, door, declaration, period, covers, existing, writer, stagingRoot } = input;
  let candidates = [...input.raw];
  let places = input.maxRawFiles;
  const unreadable: string[] = [];
  const rowRefused: string[] = [];
  while (places > 0 && candidates.length > 0) {
    const result = await maintainLedgerPeriod({
      root: repoRoot, declaration, registry: door.registryEntry, settings: door.ledgerSettings, period, covers,
      sources: { raw: candidates, compact: existing === null ? [] : [existing] }, maxRawFiles: places, writer, stagingRoot,
    });
    if (result.status === "unchanged") throw new Error(`${covers} of ${declaration.ledger} was answered ${result.reason} though raw files were named`);
    if (result.status !== "refused") return { status: "packed", result, unreadable, carried: result.carried_over };
    const { reason, path } = result;
    const refused = (kept: KeptUnreadable | null): PeriodPack => (
      { status: "refused", fault: faultOfRefusal(reason, kept), reason, read: [...rowRefused, ...candidates.slice(0, places)] }
    );
    if (path === null || (path !== existing && !candidates.includes(path))) return refused(null);
    const footer = await footerRefusalOf(input, path);
    // The writer also calls a file that is not Parquet at all unsupported, and that one no build can read.
    const isUnreadable = reason === "unreadable-member"
      || (reason === "unsupported-member" && footer === "unsupported-container" && !await isJsonLines(repoRoot, path));
    if (!isUnreadable) return refused(null);
    if (path === existing) return refused("own-file");
    if (declaration.unreadable === "refuse") return refused("kept-raw-file");
    // A file whose rows were refused held one of the day's places; a file refused on its footer never held one.
    if (footer === null) {
      places -= 1;
      rowRefused.push(path);
    }
    candidates = candidates.filter(each => each !== path);
    unreadable.push(path);
  }
  return { status: "packed", result: null, unreadable, carried: candidates.length > 0 };
}

async function footerRefusalOf<Row extends object>(input: PackPeriodInput<Row>, path: string): Promise<StoredLedgerFileRefusal | null> {
  try {
    await inspectStoredLedgerFile({
      root: join(input.repoRoot, STATE_DIRNAME), path: path.slice(STATE_DIRNAME.length + 1),
      registration: input.door.registryEntry, maxSchemaVersion: newestStampOf(input.declaration.admission),
    });
    return null;
  } catch (error) {
    if (error instanceof StoredLedgerFileRefused) return error.reason;
    throw error;
  }
}

/** A JSON-lines ledger file is a form this build does not read yet, so it is never treated as broken. */
async function isJsonLines(repoRoot: string, path: string): Promise<boolean> {
  return path.endsWith(".json") || (await readFile(join(repoRoot, path)))[0] === "{".charCodeAt(0);
}
