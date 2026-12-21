/** How is one compact period file written, one row group per chunk, without holding every row at once? */
import { mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import type { RecordBatch } from "apache-arrow";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { CompactLedgerWriteError } from "./compact-ledger-write-error";
import type { LedgerPeriod, LedgerRegistration, LedgerRowContract, LedgerSettings, PersistedLedgerFile, StoredLedgerRow } from "./ledger-types";
import { buildCompactPath, checkTrustedParent, toRelativePath } from "./ledger-paths";
import { validateLedgerInput } from "./registration";
import { buildStoredCompactRow } from "./row-identity";
import { verifyCompactLedgerFile } from "./verify-compact-ledger-file";
import { writeFileAfterCheck } from "./write-file-after-check";
import { buildArrowTable } from "./parquet/arrow-builder";
import { createIncrementalRowDigest } from "./parquet/digest-rows-incrementally";
import { createChunkEncoder } from "./parquet/encode-arrow-chunk";
import { buildEnvelopeMetadata } from "./parquet/envelope-footer";
import { createGarbagePacer } from "./parquet/pace-garbage-collection";
import { serializeGroupedParquet } from "./parquet/serialize-grouped-parquet";
import { refuseOversizeArrowBytes, refuseOversizeCells, resolveWriteLimits } from "./parquet/wasm-write-limits";
import type { WriteLimits } from "./parquet/wasm-write-limits";
import { readParquetEngineVersion } from "./parquet/wasm-serializer";
import { createFileId } from "./uuid/file-id";
import { createUnitId } from "./uuid/unit-id";

/** One row group of the file: the caller decides what a chunk is (a day, a month, a source file). */
export type CompactChunk<Row extends object> = Readonly<{
  label: string;
  rows: readonly StoredLedgerRow<Row>[];
}>;

export type WriteCompactLedgerFileInput<Row extends object> = Readonly<{
  ledger: string;
  registryEntry: LedgerRegistration;
  ledgerSettings: LedgerSettings;
  outputRoot: string;
  period: Extract<LedgerPeriod, { tier: "compact" }>;
  writerContext: WriterIdentity;
  rowContract: LedgerRowContract<Row>;
  /** Chunks in file order; each non-empty chunk becomes exactly one row group. */
  chunks: AsyncIterable<CompactChunk<Row>> | Iterable<CompactChunk<Row>>;
  /** UTC epoch milliseconds written into the envelope; omitted means the current time. */
  nowMs?: number;
  /** Lowers the engine's limits on one write, for a caller with a smaller memory budget. */
  limits?: Partial<WriteLimits>;
  /** Refuses a file over this many bytes before anything is written, so an earlier file at the path survives. */
  maxFileBytes?: number;
}>;

export type WrittenCompactLedgerFile = Readonly<{
  file: PersistedLedgerFile;
  rowGroups: number;
  bytes: number;
  file_sha256: string;
}>;

// Rows are validated, hashed and encoded in slices of this size so no copy of a whole chunk is alive.
const ROWS_PER_SLICE = 256;
const MAXIMUM_FACTS = 5;
const LABEL_PATTERN = /^[\x20-\x7e]{1,200}$/;

function describeRefusal(error: unknown): string {
  if (error instanceof z.ZodError) {
    const facts = error.issues.slice(0, MAXIMUM_FACTS).map(issue => `${issue.path.join(".") || "(row)"}: ${issue.code}`);
    return `${facts.join("; ")}${error.issues.length > MAXIMUM_FACTS ? ` (${error.issues.length} total)` : ""}`;
  }
  return error instanceof Error ? error.message : "refused";
}

async function* asAsync<T>(source: AsyncIterable<T> | Iterable<T>): AsyncGenerator<T> {
  yield* source;
}

export async function writeCompactLedgerFile<Row extends object>(
  input: WriteCompactLedgerFileInput<Row>,
): Promise<WrittenCompactLedgerFile> {
  const context = validateLedgerInput<Row>({
    ledger: input.ledger, rowContract: input.rowContract, outputRoot: input.outputRoot,
    writerContext: input.writerContext, registryEntry: input.registryEntry,
    ledgerSettings: input.ledgerSettings, period: input.period, rows: [],
  });
  const writer = context.writerContext;
  if (context.planner || writer === null) {
    throw new CompactLedgerWriteError("planner-ledger", "planner ledgers are compacted by their own maintainer");
  }
  const writtenAtMs = input.nowMs ?? Date.now();
  if (!Number.isSafeInteger(writtenAtMs) || writtenAtMs < 0) {
    throw new RangeError("nowMs must be a non-negative safe integer");
  }
  if (input.maxFileBytes !== undefined && (!Number.isSafeInteger(input.maxFileBytes) || input.maxFileBytes < 1)) {
    throw new RangeError("maxFileBytes must be a positive safe integer");
  }
  const limits = resolveWriteLimits(input.limits);
  const columns = context.columns;
  const schema = buildArrowTable(columns, []).schema;
  const digest = createIncrementalRowDigest(columns);
  const pacer = createGarbagePacer();
  const batches: RecordBatch[] = [];
  const groupRows: number[] = [];
  let cells = 0;
  let arrowBytes = 0;
  for await (const chunk of asAsync(input.chunks)) {
    if (typeof chunk.label !== "string" || !LABEL_PATTERN.test(chunk.label)) {
      throw new CompactLedgerWriteError("chunk-refused", "a chunk label must be 1 to 200 printable ASCII characters");
    }
    if (chunk.rows.length === 0) continue;
    cells += chunk.rows.length * columns.length;
    refuseOversizeCells(cells, limits);
    const encoder = createChunkEncoder(schema);
    try {
      for (let start = 0; start < chunk.rows.length; start += ROWS_PER_SLICE) {
        const stored = chunk.rows.slice(start, start + ROWS_PER_SLICE).map(candidate =>
          buildStoredCompactRow(candidate, input.rowContract.schema, context.ledger, input.period));
        digest.update(stored);
        for (const record of stored) encoder.append(record);
        pacer.rowsDone(stored.length);
      }
    } catch (error) {
      throw new CompactLedgerWriteError("chunk-refused", `chunk "${chunk.label}" was refused: ${describeRefusal(error)}`, { cause: error });
    }
    const batch = encoder.finish();
    arrowBytes += batch.data.byteLength;
    refuseOversizeArrowBytes(arrowBytes, limits);
    batches.push(batch);
    groupRows.push(chunk.rows.length);
    pacer.chunkDone();
  }
  const contentSha256 = digest.digest();
  const unitId = createUnitId({
    ledger: context.ledger, covers: input.period.covers, runId: writer.run_id, job: writer.job,
    pipelineName: writer.pipeline_name, taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
  const fileId = createFileId({ unit: unitId, attempt: writer.attempt, writtenAtMs });
  const compression = input.ledgerSettings.compression_compact;
  const metadata = buildEnvelopeMetadata({
    rowSchemaVersion: input.rowContract.schemaVersion, tier: "compact", ledger: context.ledger,
    covers: input.period.covers, period: input.period.period, writtenAtMs, identity: writer, unitId, fileId,
    contentSha256, writerVersion: await readParquetEngineVersion(), compression, builtFrom: input.period.builtFrom,
  });
  const serialized = await serializeGroupedParquet(
    schema, batches.length === 0 ? buildArrowTable(columns, []).batches : batches.splice(0), metadata, compression,
  );
  if (input.maxFileBytes !== undefined && serialized.byteLength > input.maxFileBytes) {
    throw new CompactLedgerWriteError("file-too-large", `the file would be ${serialized.byteLength} bytes, over the limit of ${input.maxFileBytes}`);
  }
  const filePath = buildCompactPath(context.outputRoot, input.registryEntry.prefix, input.period);
  const relativePath = toRelativePath(context.outputRoot, filePath);
  const target = resolve(context.outputRoot, ...relativePath.split("/"));
  await mkdir(context.outputRoot, { recursive: true });
  await checkTrustedParent(context.outputRoot, target);
  const bytesOnDisk = await writeFileAfterCheck(target, serialized, bytes => verifyCompactLedgerFile(bytes, {
    columns, contentSha256, groupRows,
    envelope: { ledger: context.ledger, covers: input.period.covers, period: input.period.period, fileId, unitId },
  }));
  return {
    file: {
      path: relativePath, file_id: fileId, unit_id: unitId, covers: input.period.covers,
      content_sha256: contentSha256, row_count: groupRows.reduce((sum, rows) => sum + rows, 0),
    },
    rowGroups: groupRows.length,
    bytes: bytesOnDisk.byteLength,
    file_sha256: createHash("sha256").update(bytesOnDisk).digest("hex"),
  };
}
