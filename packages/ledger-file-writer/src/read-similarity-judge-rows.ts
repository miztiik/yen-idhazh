/** Admit original judge rows only after their container digest has been verified. */
import { RowIdentitySchema, SchemaVersionSchema } from "@idhazh/common-contracts";
import type { FileEnvelope } from "@idhazh/common-contracts";
import { admitSimilarityJudgeRow } from "@idhazh/common-contracts/similarity-judge/admit-row";
import { RETIRED_THRESHOLD_COLUMNS } from "@idhazh/common-contracts/similarity-judge/threshold-row";
import type { Field } from "apache-arrow";
import { similarityJudgeLedgerContract } from "./judge-ledger-contract";
import { LedgerHistoryReadError } from "./ledger-history-error";
import { checkParquetFields } from "./parquet/read-verified-table";
import { rawRowMatchesWriter } from "./row-identity";
import { appendIdentityColumns, describeObjectSchema } from "./row-schema";

type JudgeContract = NonNullable<ReturnType<typeof similarityJudgeLedgerContract>>;
const identityNames = Object.keys(RowIdentitySchema.shape);
const failure = (message: string) => new LedgerHistoryReadError(message);

export function checkSimilarityJudgeFields(fields: readonly Field[], envelope: FileEnvelope, contract: JudgeContract) {
  const columns = appendIdentityColumns(describeObjectSchema(contract.schema).fields, envelope.version);
  const known = new Map(columns.map(column => [column.name, column]));
  const retired = contract.ledger === "threshold-history" ? RETIRED_THRESHOLD_COLUMNS : [];
  checkParquetFields(fields.filter(field => identityNames.includes(field.name)),
    appendIdentityColumns([], envelope.version), failure);
  for (const field of fields) {
    const column = known.get(field.name);
    if (column === undefined) {
      if (!retired.includes(field.name)) throw new LedgerHistoryReadError(`Unknown judge column ${field.name}`);
      continue;
    }
    // Historical writers sometimes marked a nullable business column non-null.
    const compatible = column.nullable && !field.nullable
      ? { ...column, nullable: false, type: { ...column.type, nullable: false } } : column;
    checkParquetFields([field], [compatible], failure);
  }
}

export function readSimilarityJudgeRows(
  records: readonly Record<string, unknown>[], envelope: FileEnvelope, contract: JudgeContract,
) {
  if (envelope.ledger !== contract.ledger
    || SchemaVersionSchema.parse(envelope.row_schema_version) > contract.schemaVersion) {
    throw new LedgerHistoryReadError("Judge file belongs to another ledger or a newer schema");
  }
  const businessNames = new Set(Object.keys(contract.schema.shape));
  return records.map(record => {
    const identity = RowIdentitySchema.parse(Object.fromEntries(identityNames.map(name => [name, record[name]])));
    if (identity.ledger !== contract.ledger || record.date !== identity.covers
      || !(identity.covers === envelope.covers
        || envelope.tier === "compact" && identity.covers.startsWith(`${envelope.covers}-`))
      || SchemaVersionSchema.parse(record.version) > envelope.row_schema_version
      || envelope.tier === "raw" && !rawRowMatchesWriter(identity, envelope.identity, envelope.unit_id)) {
      throw new LedgerHistoryReadError("Judge row differs from its stored identity or file");
    }
    const value = Object.fromEntries(Object.entries(record)
      .filter(([name]) => !identityNames.includes(name) || businessNames.has(name)));
    try {
      const row = admitSimilarityJudgeRow(contract.ledger, value, {
        mode: "stored", date: identity.covers, run_id: identity.run_id, attempt: identity.attempt,
      });
      return { identity, row };
    } catch (cause) {
      throw new LedgerHistoryReadError("Stored judge row failed native admission", { cause });
    }
  });
}
