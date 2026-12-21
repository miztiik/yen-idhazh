/** How is a named ledger file verified regardless of its stored container? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { RowIdentitySchema, SchemaVersionSchema } from "@idhazh/common-contracts";
import type { RowIdentity } from "@idhazh/common-contracts";
import type { LedgerRowContract, StoredLedgerRow } from "./ledger-types";
import { LedgerFileDecodeError, LedgerHistoryReadError } from "./ledger-history-error";
import { readLedgerParquet } from "./read-parquet";
import type { LedgerRowProjectionContract, ReadLedgerFile } from "./read-parquet";
import { readVerifiedLedgerJson } from "./read-verified-ledger-json";
import { appendIdentityColumns, describeObjectSchema } from "./row-schema";
import { createFileId } from "./uuid/file-id";
import { createUnitId } from "./uuid/unit-id";
import { rawRowMatchesWriter } from "./row-identity";
import { similarityJudgeLedgerContract } from "./judge-ledger-contract";
import { readSimilarityJudgeRows } from "./read-similarity-judge-rows";

export async function readLedgerFile<T extends object>(
  path: string, ledger: RowIdentity["ledger"],
  contract: LedgerRowContract<T> | LedgerRowProjectionContract<T> | LedgerRowContract<T>[],
): Promise<ReadLedgerFile<T>> {
  try {
    return await readFileContainer(path, ledger, contract);
  } catch (error) {
    if (error instanceof LedgerHistoryReadError || (error instanceof Error && error.name === "ZodError"
      && "issues" in error && Array.isArray(error.issues))) {
      throw new LedgerFileDecodeError("Ledger file cannot be decoded or validated", { cause: error });
    }
    throw error;
  }
}

async function readFileContainer<T extends object>(
  path: string, ledger: RowIdentity["ledger"],
  expected: LedgerRowContract<T> | LedgerRowProjectionContract<T> | LedgerRowContract<T>[],
): Promise<ReadLedgerFile<T>> {
  const bytes = await readFile(path);
  if (bytes[0] !== 0x7b) return readLedgerParquet(path, ledger, expected);
  let decoded: ReturnType<typeof readVerifiedLedgerJson>;
  try {
    decoded = readVerifiedLedgerJson(bytes);
  } catch (error) {
    throw new LedgerHistoryReadError("Ledger JSON cannot be verified", { cause: error });
  }
  const { envelope } = decoded;
  if (envelope.ledger !== ledger) throw new LedgerHistoryReadError("Ledger JSON belongs to another ledger");
  const writer = envelope.identity;
  const unit = createUnitId({
    ledger, covers: envelope.covers, runId: writer.run_id, job: writer.job,
    pipelineName: writer.pipeline_name, taskName: writer.task_name,
    shard: writer.shard, producer: writer.producer,
  });
  if (unit !== envelope.unit_id || createFileId({
    unit, attempt: writer.attempt, writtenAtMs: envelope.written_at_ms,
  }) !== envelope.file_id) throw new LedgerHistoryReadError("Ledger JSON file or unit identity differs from its writer");
  if (envelope.tier === "raw" && ![`${envelope.file_id}.json`, `${envelope.file_id}.parquet`].includes(basename(path))) {
    throw new LedgerHistoryReadError("Raw ledger JSON filename differs from its envelope");
  }
  const judge = similarityJudgeLedgerContract(ledger);
  if (judge !== undefined) {
    const rows = readSimilarityJudgeRows(decoded.rows, envelope, judge) as StoredLedgerRow<T>[];
    return { envelope, rows, bytes: bytes.byteLength, file_sha256: createHash("sha256").update(bytes).digest("hex") };
  }
  const contracts = Array.isArray(expected) ? expected : [expected];
  const matching = contracts.filter(candidate => {
    if (Array.isArray(expected) && candidate.schemaVersion !== envelope.row_schema_version) return false;
    if (!Array.isArray(expected)) return true;
    const fields = appendIdentityColumns(describeObjectSchema(candidate.schema).fields, envelope.version);
    const names = new Set(fields.map(field => field.name));
    return decoded.rows.every(row => Object.keys(row).length === names.size
      && Object.keys(row).every(name => names.has(name)));
  });
  if (matching.length !== 1 || matching[0] === undefined) {
    throw new LedgerHistoryReadError("Ledger JSON fields do not match one requested row layout");
  }
  const contract = matching[0];
  const projection = "projectedFields" in contract ? contract : undefined;
  const version = SchemaVersionSchema.parse(envelope.row_schema_version);
  if (projection === undefined ? version !== contract.schemaVersion : version > contract.schemaVersion) {
    throw new LedgerHistoryReadError("Ledger JSON belongs to another schema version");
  }
  const rowFields = Object.keys(describeObjectSchema(contract.schema).root.properties as Record<string, unknown>);
  const rows = decoded.rows.map(record => {
    const identity = RowIdentitySchema.parse(Object.fromEntries(
      Object.keys(RowIdentitySchema.shape).map(key => [key, record[key]]),
    ));
    if (identity.ledger !== ledger || !(identity.covers === envelope.covers
      || (envelope.tier === "compact" && identity.covers.startsWith(`${envelope.covers}-`)))) {
      throw new LedgerHistoryReadError("Stored JSON row belongs to another ledger or period");
    }
    if (envelope.tier === "raw" && !rawRowMatchesWriter(identity, writer, envelope.unit_id)) {
      throw new LedgerHistoryReadError("Raw JSON row identity differs from its writer envelope");
    }
    if (projection !== undefined && projection.projectedFields.some(field => !Object.hasOwn(record, field))) {
      throw new LedgerHistoryReadError("Stored JSON row is missing a projected field");
    }
    const value = projection === undefined
      ? Object.fromEntries(rowFields.map(field => [field, record[field]]))
      : Object.fromEntries(projection.projectedFields.map(field => [field, record[field]]));
    return { identity, row: contract.schema.parse(value) };
  });
  return { envelope, rows, bytes: bytes.byteLength, file_sha256: createHash("sha256").update(bytes).digest("hex") };
}
