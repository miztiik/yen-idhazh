/** What does one original ledger file prove before Council can use its rows? */
import { createHash } from "node:crypto";
import { CountSchema, NonEmptySchema, RowIdentitySchema, RunIdSchema, SchemaVersionSchema } from "@idhazh/common-contracts";
import type { CompactIndex, FileEnvelope } from "@idhazh/common-contracts";
import { z } from "zod";
import type { CouncilLedgerSpec } from "./council-ledger-registration";
import { CouncilLedgerEvidenceRefused } from "./council-ledger-source";
import { readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
import { checkParquetFields, readVerifiedParquetRows } from "./parquet/read-verified-table";
import { initializeParquetWasm } from "./parquet/wasm-serializer";
import { readVerifiedLedgerJson } from "./read-verified-ledger-json";
import { buildIdentityCells } from "./row-identity";
import { appendIdentityColumns } from "./row-schema";
import { createFileId } from "./uuid/file-id";
import { createUnitId } from "./uuid/unit-id";
import { similarityJudgeLedgerContract } from "./judge-ledger-contract";
import { checkSimilarityJudgeFields, readSimilarityJudgeRows } from "./read-similarity-judge-rows";

export const CouncilDaySchema = z.iso.date().refine(day => !day.startsWith("0000-"));

export type CouncilLedgerRow = { date: string; run_id: string; attempt: number; row: Record<string, unknown> };
export type VerifiedCouncilRow = { value: CouncilLedgerRow; unitId: string; key: string };
type CouncilFile =
  | { covers: string; period: null; fileId: string }
  | (Pick<CompactIndex["entries"][number], "covers" | "rows" | "bytes" | "file_sha256"> & { period: CompactIndex["period"] });

const failure = (message: string, cause?: unknown) => new Error(`Council ledger ${message}`, { cause });
const IdentityNames = new Set(Object.keys(RowIdentitySchema.shape));

function verifyEnvelope(envelope: FileEnvelope, spec: CouncilLedgerSpec, file: CouncilFile) {
  const raw = file.period === null;
  const writer = envelope.identity;
  const unit = createUnitId({
    ledger: spec.name, covers: file.covers, runId: writer.run_id, job: writer.job,
    pipelineName: writer.pipeline_name, taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
  if (envelope.ledger !== spec.name || envelope.covers !== file.covers || envelope.period !== file.period
    || envelope.tier !== (raw ? "raw" : "compact") || envelope.row_schema_version > spec.version
    || envelope.unit_id !== unit
    || envelope.file_id !== createFileId({ unit, attempt: writer.attempt, writtenAtMs: envelope.written_at_ms })
    || (raw && envelope.file_id !== file.fileId)) {
    throw failure("file does not match its registered location, writer identity or readable version");
  }
}

function verifyRows(
  rows: Record<string, unknown>[], envelope: FileEnvelope, spec: CouncilLedgerSpec,
): VerifiedCouncilRow[] {
  const judge = similarityJudgeLedgerContract(spec.name);
  if (judge !== undefined) {
    return readSimilarityJudgeRows(rows, envelope, judge).map(({ identity, row }) => ({
      value: { date: identity.covers, run_id: identity.run_id, attempt: identity.attempt, row },
      unitId: identity.unit_id, key: JSON.stringify(judge.settleKey.map(field => row[field])),
    }));
  }
  const rawIdentity = envelope.tier === "raw"
    ? buildIdentityCells(spec.name, envelope.covers, envelope.identity, envelope.unit_id) : undefined;
  return rows.map(cells => {
    const identity = RowIdentitySchema.parse(Object.fromEntries([...IdentityNames].map(name => [name, cells[name]])));
    const date = CouncilDaySchema.parse(identity.covers);
    const version = SchemaVersionSchema.parse(cells.version);
    if (identity.ledger !== spec.name || cells.date !== date
      || (date !== envelope.covers && !date.startsWith(`${envelope.covers}-`))
      || version > envelope.row_schema_version
      // These contracts own a business run_id, which may differ from the file writer's run.
      || (rawIdentity !== undefined && Object.entries(identity).some(([name, value]) =>
        name !== "run_id" && value !== rawIdentity[name]))) {
      throw failure("row does not belong to its file");
    }
    const key = JSON.stringify(spec.key.map(field => field === "work_part_index" ? CountSchema.parse(cells[field])
      : field === "canary_run_id" ? RunIdSchema.parse(cells[field]) : NonEmptySchema.parse(cells[field])));
    const row = Object.fromEntries(Object.entries(cells).filter(([name]) => name === "run_id" || !IdentityNames.has(name)));
    return { value: { date, run_id: identity.run_id, attempt: identity.attempt, row }, unitId: identity.unit_id, key };
  });
}

function verifyFile(bytes: Uint8Array, spec: CouncilLedgerSpec, file: CouncilFile) {
  if (file.period !== null && (bytes.byteLength !== file.bytes || (file.file_sha256 != null
    && createHash("sha256").update(bytes).digest("hex") !== file.file_sha256))) {
    throw failure("compact bytes differ from the index");
  }
  let envelope: FileEnvelope;
  let rows: Record<string, unknown>[];
  if (bytes[0] === 0x7b) { // The original JSON-lines container opens with '{'.
    ({ envelope, rows } = readVerifiedLedgerJson(bytes));
    verifyEnvelope(envelope, spec, file);
  } else {
    envelope = readLedgerParquetEnvelope(bytes, failure);
    verifyEnvelope(envelope, spec, file);
    const table = readVerifiedParquetRows(bytes, envelope.content_sha256, failure);
    const judge = similarityJudgeLedgerContract(spec.name);
    if (judge !== undefined) checkSimilarityJudgeFields(table.fields, envelope, judge);
    checkParquetFields(table.fields.filter(field => IdentityNames.has(field.name)),
      appendIdentityColumns([], envelope.version), failure);
    rows = table.rows;
  }
  if (file.period !== null && rows.length !== file.rows) throw failure("compact row count differs from the index");
  return { envelope, rows: verifyRows(rows, envelope, spec) };
}

/** Whatever fails here is the named ledger's own evidence failing, not the runtime's or the tree's. */
export async function verifyCouncilLedgerFile(bytes: Uint8Array, spec: CouncilLedgerSpec, file: CouncilFile) {
  if (bytes[0] !== 0x7b) await initializeParquetWasm();
  try {
    return verifyFile(bytes, spec, file);
  } catch (error) {
    throw new CouncilLedgerEvidenceRefused(spec.name, "Council ledger file failed verification", { cause: error });
  }
}
