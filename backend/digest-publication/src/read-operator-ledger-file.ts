/** Which admitted rows and identities does one committed ledger file hold? */
import { SchemaVersionSchema } from "@idhazh/common-contracts";
import {
  admitStoredLedgerRow, createFileId, createUnitId, parseLedgerFilePath,
  readStoredLedgerFile, readVerifiedLedgerJson, regularLedgerPath, StoredLedgerFileRefused,
} from "@idhazh/ledger-file-writer";
import type { LedgerAdmission, LedgerRegistration, StoredLedgerRow } from "@idhazh/ledger-file-writer";
import { readFile } from "node:fs/promises";
import { missing } from "./operator-ledger-layout";
import type { Declaration, FileRows, Row } from "./operator-ledger-layout";

function maxSchemaVersion(admission: LedgerAdmission<Row>): string {
  return admission.contracts.reduce(
    (newest, contract) => contract.schemaVersion > newest ? contract.schemaVersion : newest,
    "",
  );
}

function refusal(
  reason: ConstructorParameters<typeof StoredLedgerFileRefused>[0],
  path: string,
  facts: readonly string[] = [],
) {
  return new StoredLedgerFileRefused(reason, path, facts);
}

async function readJsonFile(
  stateRoot: string, path: string, registration: LedgerRegistration, declaration: Declaration,
): Promise<FileRows> {
  const location = parseLedgerFilePath(path, registration.prefix);
  if (location?.suffix !== "json") throw refusal("path-refused", path);
  let bytes: Buffer;
  try {
    const absolute = await regularLedgerPath(
      stateRoot, path, "file", () => refusal("path-refused", path),
    );
    bytes = await readFile(absolute);
  } catch (error) {
    if (missing(error)) throw refusal("file-missing", path);
    if (error instanceof StoredLedgerFileRefused) throw error;
    throw error;
  }

  let decoded: ReturnType<typeof readVerifiedLedgerJson>;
  try {
    decoded = readVerifiedLedgerJson(bytes);
  } catch {
    throw refusal("container-malformed", path);
  }
  const { envelope } = decoded;
  if (
    envelope.ledger !== registration.name
    || envelope.tier !== location.tier
    || envelope.period !== location.period
    || envelope.covers !== location.covers
  ) {
    throw refusal("location-mismatch", path);
  }
  if (
    SchemaVersionSchema.parse(envelope.row_schema_version)
    > maxSchemaVersion(declaration.admission)
  ) {
    throw refusal("schema-too-new", path);
  }

  const writer = envelope.identity;
  let unit: string;
  try {
    unit = createUnitId({
      ledger: registration.name, covers: envelope.covers, runId: writer.run_id, job: writer.job,
      pipelineName: writer.pipeline_name, taskName: writer.task_name, shard: writer.shard,
      producer: writer.producer,
    });
  } catch {
    throw refusal("envelope-mismatch", path);
  }
  const fileId = createFileId({
    unit, attempt: writer.attempt, writtenAtMs: envelope.written_at_ms,
  });
  if (
    unit !== envelope.unit_id || fileId !== envelope.file_id
    || (location.tier === "raw" && location.fileId !== envelope.file_id)
  ) {
    throw refusal("envelope-mismatch", path);
  }

  const rows: StoredLedgerRow<Row>[] = [];
  for (const [index, cells] of decoded.rows.entries()) {
    const admitted = admitStoredLedgerRow(cells, {
      ledger: registration.name, envelope, admission: declaration.admission,
    });
    if (!admitted.ok) {
      throw refusal(admitted.reason, path, [`row ${index}`, ...admitted.facts]);
    }
    rows.push({ identity: admitted.identity, row: admitted.row });
  }
  if (declaration.admission.fileBelongs?.(envelope, rows.length) === false) {
    throw refusal("envelope-mismatch", path);
  }
  return { envelope, rows };
}

export async function readAdmittedFile(
  stateRoot: string, path: string, registration: LedgerRegistration, declaration: Declaration,
): Promise<FileRows> {
  if (path.endsWith(".parquet")) {
    return readStoredLedgerFile({
      root: stateRoot, path, registration, admission: declaration.admission,
    });
  }
  if (path.endsWith(".json")) return readJsonFile(stateRoot, path, registration, declaration);
  throw refusal("unsupported-container", path);
}

export function orderedRaw(files: readonly FileRows[]): FileRows[] {
  return [...files].sort((left, right) =>
    left.envelope.written_at_ms - right.envelope.written_at_ms
    || left.envelope.file_id.localeCompare(right.envelope.file_id));
}

export function settle(
  files: readonly (readonly StoredLedgerRow<Row>[])[],
  declaration: Declaration,
  onWarning: (kind: "settled-cell", cell: string) => void,
): StoredLedgerRow<Row>[] {
  const settled = declaration.settle(files);
  for (const dropped of settled.droppedCells) onWarning("settled-cell", dropped.cell);
  for (const unreadable of settled.unreadablePreferences) {
    onWarning("settled-cell", unreadable.reason);
  }
  return [...settled.rows];
}
