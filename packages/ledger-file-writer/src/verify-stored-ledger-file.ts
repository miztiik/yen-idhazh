/** Does one stored ledger file pass every check the reader makes, when it is decoded one row group at a time? */
import { PlannerLedgerNameSchema, RelPathSchema } from "@idhazh/common-contracts";
import type { FileEnvelope } from "@idhazh/common-contracts";
import { Table } from "apache-arrow";
import { readMetadata } from "parquet-wasm/esm";
import { admitStoredLedgerRow, IDENTITY_COLUMNS } from "./admit-stored-ledger-row";
import type { LedgerAdmission } from "./declare-ledger-admission";
import { inspectStoredLedgerFile } from "./inspect-stored-ledger-file";
import { listDeclaredColumns } from "./list-declared-columns";
import type { LedgerRegistration, StoredLedgerRow } from "./ledger-types";
import { decodeStoredColumns, StoredColumnsRefused } from "./parquet/decode-stored-columns";
import { createIncrementalRowDigest } from "./parquet/digest-rows-incrementally";
import type { IncrementalRowDigest } from "./parquet/digest-rows-incrementally";
import type { GarbagePacer } from "./parquet/pace-garbage-collection";
import { decodeParquetTable } from "./parquet/read-verified-table";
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

/** What the reader proves about one file, apart from its rows. */
export type StoredLedgerFileFacts = Readonly<{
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
}>;

class ContainerFailure extends Error {}
const containerFailure = (message: string, cause?: unknown) =>
  cause === undefined ? new Error(message) : new ContainerFailure(message, { cause });

function countRowGroups(bytes: Uint8Array): number {
  const metadata = readMetadata(bytes);
  try { return metadata.numRowGroups(); } finally { metadata.free(); }
}

/** One row group's columns; `null` decodes a file that has no row group. */
export function decodeStoredRowGroup(bytes: Uint8Array, group: number | null): Table {
  return decodeParquetTable(bytes, containerFailure, group);
}

/** Row objects are made one of these at a time, so only one batch of cells is alive beside what is kept of them. */
export const batchesOf = (table: Table): Table[] => table.batches.map(batch => new Table(table.schema, [batch]));

/**
 * Hands every admitted row to `onRow` with its row group, and refuses a file in the order a file decoded whole would be
 * refused: its container, an unknown column, its cells, its footer digest, its ledger's own file rule, then its first
 * refused row. So a later check waits until every row group is decoded, and no row handed over is good until this returns.
 */
export async function verifyStoredLedgerFile<Row extends object>(
  input: ReadStoredLedgerFileInput<Row>,
  onRow: (row: StoredLedgerRow<Row>, group: number) => void,
  pacer?: GarbagePacer,
) {
  const { root, path, registration, admission } = input;
  validateRegistration(registration.name, registration);
  if (PlannerLedgerNameSchema.safeParse(registration.name).success) {
    throw new TypeError("planner ledgers are read by readPlannerParquet");
  }
  const safePath = RelPathSchema.safeParse(path).success ? path : "(invalid path)";
  const refuse = (reason: StoredLedgerFileRefusal, ...facts: string[]) =>
    new StoredLedgerFileRefused(reason, safePath, facts);
  const { location, bytes, fileSha256, envelope } = await inspectStoredLedgerFile({
    root, path, registration,
    maxSchemaVersion: admission.contracts.reduce((newest, { schemaVersion }) =>
      schemaVersion > newest ? schemaVersion : newest, ""),
  });
  const accounted = new Set<string>([
    ...IDENTITY_COLUMNS, ...(admission.migrate?.retired ?? []),
    ...admission.contracts.flatMap(({ schema }) => [...listDeclaredColumns(schema)]),
  ]);
  const context = { ledger: registration.name, envelope, admission };
  const rowGroups = countRowGroups(bytes);
  const groups = rowGroups === 0 ? [null] : Array.from({ length: rowGroups }, (_unused, group) => group);

  let columns: readonly string[] = [];
  let undeclared = 0;
  let columnRefusal: StoredColumnsRefused["reason"] | undefined;
  let columnsIncomplete = false;
  let digest: IncrementalRowDigest | undefined;
  let undigestable = false;
  let rowRefusal: StoredLedgerFileRefused | undefined;
  let rowCount = 0;
  let reachedOlderContract = false;
  for (const group of groups) {
    let table: Table;
    try {
      table = decodeStoredRowGroup(bytes, group);
    } catch (error) {
      if (error instanceof ContainerFailure) throw refuse("container-malformed");
      throw error;
    }
    undeclared = table.schema.fields.filter(({ name }) => !accounted.has(name)).length;
    if (undeclared === 0 && columnRefusal === undefined) {
      try {
        for (const batch of batchesOf(table)) {
          const { fields, rows } = decodeStoredColumns(batch);
          columns = fields.map(({ name }) => name);
          columnsIncomplete ||= admission.fileColumnsComplete?.(fields, {
            schemaVersion: envelope.row_schema_version,
            envelopeVersion: envelope.version,
            tier: envelope.tier,
          }) === false;
          digest ??= createIncrementalRowDigest(fields);
          if (undigestable) continue;
          try {
            digest.update(rows);
          } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            undigestable = true;
            continue;
          }
          for (const cells of rows) {
            const index = rowCount++;
            if (rowRefusal !== undefined) continue;
            const admitted = admitStoredLedgerRow(cells, context);
            if (!admitted.ok) {
              rowRefusal = refuse(admitted.reason, `row ${index}`, ...admitted.facts);
              continue;
            }
            reachedOlderContract ||= admitted.contractIndex > 0;
            onRow({ identity: admitted.identity, row: admitted.row }, group ?? 0);
          }
          pacer?.rowsDone(rows.length);
        }
      } catch (error) {
        if (!(error instanceof StoredColumnsRefused)) throw error;
        columnRefusal = error.reason;
      }
    }
    pacer?.chunkDone();
  }
  if (undeclared > 0) throw refuse("unknown-column", `${undeclared} undeclared column(s)`);
  if (columnRefusal !== undefined) throw refuse(columnRefusal);
  if (columnsIncomplete) throw refuse("row-refused", "columns: incomplete");
  if (undigestable) throw refuse("container-malformed");
  if (digest?.digest() !== envelope.content_sha256) throw refuse("digest-mismatch");
  if (admission.fileBelongs?.(envelope, rowCount) === false) throw refuse("envelope-mismatch");
  if (rowRefusal !== undefined) throw rowRefusal;

  const current = new Set([
    ...listDeclaredColumns(admission.contracts[0].schema),
    ...appendIdentityColumns([], envelope.version).map(({ name }) => name),
  ]);
  const facts: StoredLedgerFileFacts = {
    path, tier: location.tier, period: location.period, covers: location.covers, envelope,
    contentSha256: envelope.content_sha256, fileSha256, bytes: bytes.byteLength, rowGroups, columns,
    migrated: reachedOlderContract || columns.length !== current.size || columns.some(name => !current.has(name)),
  };
  return { facts, content: bytes, context };
}
