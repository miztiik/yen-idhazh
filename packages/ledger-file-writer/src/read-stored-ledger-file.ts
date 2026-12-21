/** Which validated rows, with their identities, does one committed ledger file hold, whatever layout it was written in? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PlannerLedgerNameSchema, RelPathSchema } from "@idhazh/common-contracts";
import type { FileEnvelope } from "@idhazh/common-contracts";
import type { Table } from "apache-arrow";
import { readMetadata } from "parquet-wasm/esm";
import { admitStoredLedgerRow, IDENTITY_COLUMNS } from "./admit-stored-ledger-row";
import type { LedgerAdmission } from "./declare-ledger-admission";
import { findEnvelopeMismatch } from "./find-envelope-mismatch";
import type { EnvelopeMismatch } from "./find-envelope-mismatch";
import { listDeclaredColumns } from "./list-declared-columns";
import type { LedgerRegistration, StoredLedgerRow } from "./ledger-types";
import { decodeStoredColumns, StoredColumnsRefused } from "./parquet/decode-stored-columns";
import type { StoredColumns } from "./parquet/decode-stored-columns";
import { readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
import { decodeParquetTable } from "./parquet/read-verified-table";
import { digestRows } from "./parquet/row-digest";
import { initializeParquetWasm } from "./parquet/wasm-serializer";
import { parseLedgerFilePath } from "./parse-ledger-file-path";
import { isMissingLedgerPath, regularLedgerPath } from "./regular-ledger-path";
import { validateRegistration } from "./registration";
import { appendIdentityColumns } from "./row-schema";
import { StoredLedgerFileRefused } from "./stored-ledger-file-refused";
import type { StoredLedgerFileRefusal } from "./stored-ledger-file-refused";

export type ReadStoredLedgerFileInput<Row extends object> = Readonly<{
  /** The state root every ledger path is relative to. */
  root: string;
  /** The file's POSIX path relative to `root`. */
  path: string;
  registration: LedgerRegistration;
  admission: LedgerAdmission<Row>;
}>;

export type StoredLedgerFile<Row extends object> = Readonly<{
  path: string;
  tier: "raw" | "compact";
  period: "daily" | "monthly" | "yearly" | null;
  covers: string;
  envelope: FileEnvelope;
  /** The canonical digest of the decoded rows, proven equal to the footer's. */
  contentSha256: string;
  fileSha256: string;
  bytes: number;
  rowGroups: number;
  /** The file's own column names in file order. */
  columns: readonly string[];
  /** True when the file is not in the ledger's current layout, or a row needed an older contract. */
  migrated: boolean;
  rows: readonly StoredLedgerRow<Row>[];
}>;

const PARQUET_MAGIC = [0x50, 0x41, 0x52, 0x31];

class ContainerFailure extends Error {}
const containerFailure = (message: string, cause?: unknown) =>
  cause === undefined ? new Error(message) : new ContainerFailure(message, { cause });

const MISMATCH_REFUSALS = {
  ledger: "envelope-mismatch", "unit-id": "envelope-mismatch", "file-id": "envelope-mismatch",
  "schema-version": "schema-too-new", covers: "location-mismatch", period: "location-mismatch",
  tier: "location-mismatch", "file-name": "location-mismatch",
} as const satisfies Record<EnvelopeMismatch, StoredLedgerFileRefusal>;

function countRowGroups(bytes: Uint8Array): number {
  const metadata = readMetadata(bytes);
  try { return metadata.numRowGroups(); } finally { metadata.free(); }
}

export async function readStoredLedgerFile<Row extends object>(
  input: ReadStoredLedgerFileInput<Row>,
): Promise<StoredLedgerFile<Row>> {
  const { root, path, registration, admission } = input;
  validateRegistration(registration.name, registration);
  if (PlannerLedgerNameSchema.safeParse(registration.name).success) {
    throw new TypeError("planner ledgers are read by readPlannerParquet");
  }
  const safePath = RelPathSchema.safeParse(path).success ? path : "(invalid path)";
  const refuse = (reason: StoredLedgerFileRefusal, ...facts: string[]) =>
    new StoredLedgerFileRefused(reason, safePath, facts);
  const location = safePath === path ? parseLedgerFilePath(path, registration.prefix) : undefined;
  if (location === undefined) throw refuse("path-refused");
  let absolute: string;
  try {
    absolute = await regularLedgerPath(root, path, "file", () => refuse("path-refused"));
  } catch (error) {
    throw isMissingLedgerPath(error) ? refuse("file-missing") : error;
  }

  const bytes = await readFile(absolute);
  const fileSha256 = createHash("sha256").update(bytes).digest("hex");
  if (!PARQUET_MAGIC.every((byte, index) => bytes[index] === byte)) throw refuse("unsupported-container");
  if (location.suffix !== "parquet") throw refuse("location-mismatch");
  await initializeParquetWasm();
  let envelope: FileEnvelope;
  try {
    envelope = readLedgerParquetEnvelope(bytes, containerFailure);
  } catch (error) {
    throw refuse(error instanceof ContainerFailure ? "container-malformed" : "envelope-mismatch");
  }
  const mismatch = findEnvelopeMismatch(envelope, {
    ledger: registration.name, covers: location.covers, period: location.period, fileId: location.fileId,
    maxSchemaVersion: admission.contracts.reduce((newest, { schemaVersion }) =>
      schemaVersion > newest ? schemaVersion : newest, ""),
  });
  if (mismatch !== undefined) throw refuse(MISMATCH_REFUSALS[mismatch]);

  let table: Table;
  try {
    table = decodeParquetTable(bytes, containerFailure);
  } catch (error) {
    if (error instanceof ContainerFailure) throw refuse("container-malformed");
    throw error;
  }
  const accounted = new Set<string>([
    ...IDENTITY_COLUMNS, ...(admission.migrate?.retired ?? []),
    ...admission.contracts.flatMap(({ schema }) => [...listDeclaredColumns(schema)]),
  ]);
  const undeclared = table.schema.fields.filter(({ name }) => !accounted.has(name)).length;
  if (undeclared > 0) throw refuse("unknown-column", `${undeclared} undeclared column(s)`);

  let decoded: StoredColumns;
  try {
    decoded = decodeStoredColumns(table);
  } catch (error) {
    throw error instanceof StoredColumnsRefused ? refuse(error.reason) : error;
  }
  let digest: string;
  try {
    digest = digestRows(decoded.rows, decoded.fields);
  } catch (error) {
    throw error instanceof TypeError ? refuse("container-malformed") : error;
  }
  if (digest !== envelope.content_sha256) throw refuse("digest-mismatch");

  const context = { ledger: registration.name, envelope, admission };
  let reachedOlderContract = false;
  const rows = decoded.rows.map((cells, index): StoredLedgerRow<Row> => {
    const admitted = admitStoredLedgerRow(cells, context);
    if (!admitted.ok) throw refuse(admitted.reason, `row ${index}`, ...admitted.facts);
    reachedOlderContract ||= admitted.contractIndex > 0;
    return { identity: admitted.identity, row: admitted.row };
  });
  const current = new Set([
    ...listDeclaredColumns(admission.contracts[0].schema),
    ...appendIdentityColumns([], envelope.version).map(({ name }) => name),
  ]);
  const columns = decoded.fields.map(({ name }) => name);
  return {
    path, tier: location.tier, period: location.period, covers: location.covers, envelope,
    contentSha256: envelope.content_sha256, fileSha256, bytes: bytes.byteLength, rowGroups: countRowGroups(bytes),
    columns, rows,
    migrated: reachedOlderContract || columns.length !== current.size || columns.some(name => !current.has(name)),
  };
}
