/** Which verified non-planner Parquet records already exist in one job-local day? */
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { RowIdentitySchema } from "@idhazh/common-contracts";
import type { FileEnvelope } from "@idhazh/common-contracts";
import { PersistedLedgerFileSchema } from "./ledger-file-receipt";
import { buildRawDayPath, toRelativePath } from "./ledger-paths";
import type { LedgerRegistration, LedgerRowContract, PersistedLedgerFile, StoredLedgerRow } from "./ledger-types";
import { readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
import { checkParquetFields, decodeParquetTable, verifyParquetRows } from "./parquet/read-verified-table";
import { initializeParquetWasm } from "./parquet/wasm-serializer";
import { validatePeriod, validateRegistration } from "./registration";
import { buildIdentityCells } from "./row-identity";
import { appendIdentityColumns, describeObjectSchema } from "./row-schema";
import { createFileId } from "./uuid/file-id";
import { createUnitId } from "./uuid/unit-id";

const RawFileNameSchema = z.uuid({ version: "v8" });
const rawFailure = (message: string, cause?: unknown) => new Error(`Raw ledger ${message}`, { cause });

async function findPrivateDay(root: string, relativeDay: string): Promise<string | null> {
  try {
    let path = await realpath(root);
    for (const segment of relativeDay.split("/")) {
      path = join(path, segment);
      if (!(await lstat(path)).isDirectory()) throw rawFailure("day is not a regular directory below its root");
    }
    return path;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

type CheckedFile<T extends object> = { envelope: FileEnvelope; rows: StoredLedgerRow<T>[]; receipt: PersistedLedgerFile };

export async function verifyPrivateRawFile<T extends object>(
  bytes: Uint8Array, fileId: string, registration: LedgerRegistration, covers: string,
  contract: LedgerRowContract<T> | LedgerRowContract<T>[],
): Promise<CheckedFile<T>> {
  validateRegistration(registration.name, registration);
  validatePeriod({ tier: "raw", covers });
  const file_id = RawFileNameSchema.parse(fileId);
  if (file_id !== file_id.toLowerCase()) throw rawFailure("file identifier must be lowercase");
  const relativeDay = toRelativePath(".", buildRawDayPath(".", registration.prefix, covers));
  await initializeParquetWasm();
  return decodeFile(bytes, file_id, registration.name, covers, relativeDay, contract);
}

function decodeFile<T extends object>(
  bytes: Uint8Array, file_id: string, ledger: string, covers: string, relativeDay: string,
  contract: LedgerRowContract<T> | LedgerRowContract<T>[],
): CheckedFile<T> {
  const contracts = Array.isArray(contract) ? contract : [contract];
  const identityNames = Object.keys(RowIdentitySchema.shape);
  const envelope = readLedgerParquetEnvelope(bytes, rawFailure);
  const versions = contracts.filter(known => known.schemaVersion === envelope.row_schema_version);
  const writer = envelope.identity;
  const unit_id = createUnitId({
    ledger, covers, runId: writer.run_id, job: writer.job, pipelineName: writer.pipeline_name,
    taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
  if (envelope.tier !== "raw" || envelope.ledger !== ledger || envelope.covers !== covers
    || versions.length === 0 || envelope.unit_id !== unit_id
    || envelope.file_id !== file_id
    || createFileId({ unit: unit_id, attempt: writer.attempt, writtenAtMs: envelope.written_at_ms }) !== file_id) {
    throw rawFailure("file does not match its declared identity, day and schema");
  }
  const table = decodeParquetTable(bytes, rawFailure);
  const names = new Set(table.schema.fields.map(field => field.name));
  const layouts = versions.map(({ schema }) => {
    const business = describeObjectSchema(schema).fields;
    return { schema, business, columns: appendIdentityColumns(business, envelope.version) };
  });
  const matches = layouts.filter(({ columns }) =>
    columns.length === names.size && columns.every(column => names.has(column.name)));
  const [layout] = matches;
  if (layout === undefined || matches.length !== 1) throw rawFailure("Arrow columns do not match one declared row layout");
  checkParquetFields(table.schema.fields, layout.columns, rawFailure);
  const decoded = verifyParquetRows(table, envelope.content_sha256, rawFailure);
  const stamped = buildIdentityCells(ledger, covers, writer, unit_id);
  const rows = decoded.rows.map(cells => {
    const identity = RowIdentitySchema.parse(Object.fromEntries(identityNames.map(name => [name, cells[name]])));
    if (Object.entries(stamped).some(([name, value]) => cells[name] !== value)) {
      throw rawFailure("row identity differs from its footer");
    }
    const row = layout.schema.parse(Object.fromEntries(layout.business.map(({ name }) => [name, cells[name]])));
    if ("version" in row && row.version !== envelope.row_schema_version) {
      throw rawFailure("row schema stamp differs from its footer");
    }
    return { identity, row };
  });
  return { envelope, rows, receipt: PersistedLedgerFileSchema.parse({
    path: `${relativeDay}/${file_id}.parquet`, file_id, unit_id, covers,
    content_sha256: envelope.content_sha256, row_count: rows.length,
  }) };
}

export async function* readPrivateRawDay<T extends object>(
  root: string, registration: LedgerRegistration, covers: string,
  contract: LedgerRowContract<T> | LedgerRowContract<T>[],
): AsyncGenerator<CheckedFile<T>> {
  const ledger = registration.name;
  validateRegistration(ledger, registration);
  validatePeriod({ tier: "raw", covers });
  const relativeDay = toRelativePath(root, buildRawDayPath(root, registration.prefix, covers));
  const directory = await findPrivateDay(root, relativeDay);
  if (directory === null) return;
  await initializeParquetWasm();
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.name.endsWith(".parquet")) continue; // An atomic write's temporary file is not a completed record.
    const file_id = entry.name.slice(0, -".parquet".length);
    if (!entry.isFile() || file_id !== file_id.toLowerCase() || !RawFileNameSchema.safeParse(file_id).success) {
      throw rawFailure("day contains an invalid Parquet member");
    }
    yield decodeFile(await readFile(join(directory, entry.name)), file_id, ledger, covers, relativeDay, contract);
  }
}
