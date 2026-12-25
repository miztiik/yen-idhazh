/** How do the canary's bounded fixture rows enter and leave the native ledger door? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  DateStampSchema, LedgerNameSchema, PositiveCountSchema, RunIdSchema, runShardsContract,
  WriterIdentitySchema,
} from "@idhazh/common-contracts";
import {
  LEDGER_DECLARATIONS, persistLedger, readLedgerDay, recordDigestRunShards,
} from "@idhazh/ledger-file-writer";
import type {
  DoorLedgerDeclaration, LedgerDeclaration, LedgerRowContract, PersistedLedgerFile,
  ReadLedgerFile, StoredLedgerRow,
} from "@idhazh/ledger-file-writer";
import { z } from "zod";
import {
  foldersOf, compactIndexPathOf,
} from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";
import { rawDayFolderOf } from "./name-raw-day-folder";
import { DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { readLedgerDoor } from "./read-ledger-door";

const DECLARATIONS: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;
const RawRowSchema = z.record(z.string(), z.unknown());
const FixtureLedgerNameSchema = LedgerNameSchema.refine((name) => (
  DECLARATIONS[name]?.storage === "door"
), "the canary bridge names a raw-and-compact door ledger");

const WriteFileSchema = z.strictObject({
  ledger: FixtureLedgerNameSchema,
  covers: DateStampSchema,
  writer: WriterIdentitySchema,
  rows: z.array(RawRowSchema).min(1),
});
const WriteRequestSchema = z.strictObject({
  operation: z.literal("write"),
  state_root: z.string().min(1),
  files: z.array(WriteFileSchema).min(1),
});
const ReadRequestSchema = z.strictObject({
  operation: z.literal("read"),
  state_root: z.string().min(1),
  ledger: FixtureLedgerNameSchema,
  days: z.array(DateStampSchema).min(1),
});
const RunShardsRequestSchema = z.strictObject({
  operation: z.literal("write-run-shards"),
  state_root: z.string().min(1),
  digest_root: z.string().min(1),
  days: z.array(DateStampSchema).min(1),
  writer: WriterIdentitySchema,
});
const HistoricalRunSchema = z.object({
  run_id: RunIdSchema,
  shards: PositiveCountSchema.nullable().optional().transform(value => value ?? null),
});
const HistoricalManifestSchema = z.object({
  date: DateStampSchema,
  runs: z.array(HistoricalRunSchema),
});
const RequestSchema = z.discriminatedUnion("operation", [
  WriteRequestSchema, ReadRequestSchema, RunShardsRequestSchema,
]);

type PreparedWrite = Readonly<{
  input: z.infer<typeof WriteFileSchema>;
  declaration: DoorLedgerDeclaration<object>;
  contract: LedgerRowContract<object>;
  rows: readonly object[];
}>;

function doorDeclaration(ledger: string): DoorLedgerDeclaration<object> {
  const declaration = DECLARATIONS[ledger];
  if (declaration?.storage !== "door") throw new Error(`${ledger} is not a canary door ledger`);
  return declaration;
}

function chooseContract(
  ledger: string,
  declaration: DoorLedgerDeclaration<object>,
  rows: readonly Record<string, unknown>[],
): Readonly<{ contract: LedgerRowContract<object>; parsed: object[] }> {
  let firstFailure: string | undefined;
  for (const contract of declaration.admission.contracts) {
    const parsed: object[] = [];
    let accepted = true;
    for (const row of rows) {
      const result = contract.schema.safeParse(row);
      if (!result.success) {
        firstFailure ??= result.error.issues.map(issue => issue.message).join(", ");
        accepted = false;
        break;
      }
      parsed.push(result.data);
    }
    if (accepted) return { contract, parsed };
  }
  throw new Error(`${ledger} fixture row breaks its declared contract: ${firstFailure ?? "unreadable row"}`);
}

function prepareWrite(input: z.infer<typeof WriteFileSchema>): PreparedWrite {
  const declaration = doorDeclaration(input.ledger);
  const { contract, parsed } = chooseContract(input.ledger, declaration, input.rows);
  if (!declaration.dateless && parsed.some(row =>
    !Object.hasOwn(row, "date") || (row as Record<string, unknown>).date !== input.covers)) {
    throw new Error(`${input.ledger} fixture row names another UTC day than its file`);
  }
  return { input, declaration, contract, rows: parsed };
}

function refuseDuplicateKeys(writes: readonly PreparedWrite[]): void {
  const held = new Map<string, Set<string>>();
  for (const write of writes) {
    const scope = `${write.input.ledger}:${write.input.covers}`;
    const seen = held.get(scope) ?? new Set<string>();
    held.set(scope, seen);
    for (const row of write.rows) {
      const key = JSON.stringify(write.declaration.key.map(
        name => (row as Record<string, unknown>)[name],
      ));
      if (seen.has(key)) throw new Error(`duplicate ${write.input.ledger} fixture key: ${key}`);
      seen.add(key);
    }
  }
}

async function writeFixtures(input: z.infer<typeof WriteRequestSchema>) {
  const writes = input.files.map(prepareWrite);
  refuseDuplicateKeys(writes);
  const files: PersistedLedgerFile[] = [];
  let filed = 0;
  for (const write of writes) {
    const door = await readLedgerDoor(DEFAULT_CONFIG_DIR, write.input.ledger);
    const result = await persistLedger({
      ledger: write.input.ledger,
      rowContract: write.contract,
      outputRoot: resolve(input.state_root),
      writerContext: write.input.writer,
      registryEntry: door.registryEntry,
      ledgerSettings: door.ledgerSettings,
      period: { tier: "raw", covers: write.input.covers },
      rows: write.rows,
    });
    if (result.status === "written") {
      filed += write.rows.length;
      files.push(...result.files);
    }
  }
  return { operation: "write" as const, filed, files };
}

function belowState(stateRelativePath: string): string {
  if (!stateRelativePath.startsWith("state/")) throw new Error("ledger folder is outside state/");
  return stateRelativePath.slice("state/".length);
}

function foldersFor(
  ledger: string,
  registration: Readonly<{ name: string; grain: "raw-and-compact"; prefix: readonly string[] }>,
): LedgerFolders {
  return foldersOf({
    name: ledger, grain: registration.grain, prefix: registration.prefix.join("/"),
  });
}

async function readFixtureDay(
  stateRoot: string,
  ledger: ReturnType<typeof LedgerNameSchema.parse>,
  day: string,
): Promise<Readonly<{
  files: readonly ReadLedgerFile<object>[];
  rows: readonly StoredLedgerRow<object>[];
}>> {
  const declaration = doorDeclaration(ledger);
  const door = await readLedgerDoor(DEFAULT_CONFIG_DIR, ledger);
  const folders = foldersFor(ledger, door.registryEntry);
  const state = resolve(stateRoot);
  const indexes = {
    daily: join(state, ...belowState(compactIndexPathOf(folders, "daily")).split("/")),
    monthly: join(state, ...belowState(compactIndexPathOf(folders, "monthly")).split("/")),
    yearly: join(state, ...belowState(compactIndexPathOf(folders, "yearly")).split("/")),
  };
  const held = await readLedgerDay({
    ledger,
    day,
    contract: [...declaration.admission.contracts],
    indexes,
    rawDirectory: { root: state, path: belowState(rawDayFolderOf(folders, day)) },
  });
  const admitted = new Set(held.rows);
  // File positions choose duplicate-attempt winners, so filter rows without flattening the files.
  const admittedByFile = held.files.map(file => file.rows.filter(row => admitted.has(row)));
  return {
    files: held.files,
    rows: declaration.settle(admittedByFile).rows,
  };
}

async function readFixtures(input: z.infer<typeof ReadRequestSchema>) {
  const rows: StoredLedgerRow<object>[] = [];
  for (const day of input.days) {
    rows.push(...(await readFixtureDay(input.state_root, input.ledger, day)).rows);
  }
  return { operation: "read" as const, rows };
}

async function missingManifest(path: string) {
  try {
    const historical = HistoricalManifestSchema.parse(JSON.parse(await readFile(path, "utf8")));
    const latest = new Map<string, z.infer<typeof HistoricalRunSchema>>();
    for (const run of historical.runs) {
      if (!latest.has(run.run_id) || run.shards !== null) latest.set(run.run_id, run);
    }
    return { date: historical.date, runs: [...latest.values()] };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeRunShards(input: z.infer<typeof RunShardsRequestSchema>) {
  const door = await readLedgerDoor(DEFAULT_CONFIG_DIR, "run-shards");
  let records = 0;
  for (const day of input.days) {
    const path = join(resolve(input.digest_root), ...day.split("-"), "run.json");
    const manifest = await missingManifest(path);
    if (manifest === null) continue;
    if (manifest.date !== day) throw new Error(`${path} names ${manifest.date}, not ${day}`);
    const previous = await readFixtureDay(input.state_root, "run-shards", day);
    const previousFiles = previous.files.map(file => ({
      ...file,
      rows: file.rows.map(held => ({
        ...held, row: runShardsContract.schema.parse(held.row),
      })),
    }));
    const result = await recordDigestRunShards({
      manifest,
      previousFiles,
      writer: input.writer,
      registration: door.registryEntry,
      settings: door.ledgerSettings,
      stateRoot: resolve(input.state_root),
    });
    records += result.files.reduce(
      (total: number, file: PersistedLedgerFile) => total + file.row_count,
      0,
    );
  }
  return { operation: "write-run-shards" as const, records };
}

export async function runCanaryLedgerFixtureRequest(input: unknown) {
  const request = RequestSchema.parse(input);
  if (request.operation === "write") return writeFixtures(request);
  if (request.operation === "read") return readFixtures(request);
  return writeRunShards(request);
}

if (import.meta.main) {
  process.stdout.write(`${JSON.stringify(
    await runCanaryLedgerFixtureRequest(await Bun.stdin.json()),
  )}\n`);
}
