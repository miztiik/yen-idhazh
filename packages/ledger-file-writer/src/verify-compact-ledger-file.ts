/** Does a written compact file still hold the rows, row groups and digest it was written with? */
import { tableFromIPC, Table } from "apache-arrow";
import { readMetadata, readParquet } from "parquet-wasm/esm";
import { CompactLedgerWriteError } from "./compact-ledger-write-error";
import { createIncrementalRowDigest } from "./parquet/digest-rows-incrementally";
import { createGarbagePacer } from "./parquet/pace-garbage-collection";
import { readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
import { decodeParquetRows, parquetFieldMismatch } from "./parquet/read-verified-table";
import type { LogicalField } from "./parquet/row-digest";
import { initializeParquetWasm } from "./parquet/wasm-serializer";

export type CompactFileExpectation = Readonly<{
  columns: readonly LogicalField[];
  contentSha256: string;
  /** Rows in each row group, in file order; an empty period has none. */
  groupRows: readonly number[];
  envelope: Readonly<{
    ledger: string; covers: string; period: "daily" | "monthly" | "yearly"; fileId: string; unitId: string;
  }>;
}>;

const readBackFailure = (message: string, cause?: unknown) =>
  new CompactLedgerWriteError("read-back", message, cause === undefined ? undefined : { cause });

function expectEqual(name: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) throw readBackFailure(`the written file's ${name} differs from what was written`);
}

function decoded<T>(read: () => T, what: string): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof CompactLedgerWriteError) throw error;
    throw readBackFailure(`${what} could not be decoded`, error);
  }
}

/** Reads the file's own bytes back one row group at a time and refuses any difference from the write. */
export async function verifyCompactLedgerFile(bytes: Uint8Array, expected: CompactFileExpectation): Promise<void> {
  await initializeParquetWasm();
  const envelope = decoded(() => readLedgerParquetEnvelope(bytes, readBackFailure), "the footer envelope");
  expectEqual("tier", envelope.tier, "compact");
  expectEqual("ledger", envelope.ledger, expected.envelope.ledger);
  expectEqual("covers", envelope.covers, expected.envelope.covers);
  expectEqual("period", envelope.period, expected.envelope.period);
  expectEqual("file identifier", envelope.file_id, expected.envelope.fileId);
  expectEqual("unit identifier", envelope.unit_id, expected.envelope.unitId);
  expectEqual("footer digest", envelope.content_sha256, expected.contentSha256);

  const metadata = decoded(() => readMetadata(bytes), "the footer");
  const groupRows: number[] = [];
  let footerRows = 0;
  try {
    for (let group = 0; group < metadata.numRowGroups(); group++) {
      const held = metadata.rowGroup(group);
      groupRows.push(held.numRows());
      held.free();
    }
    const footer = metadata.fileMetadata();
    footerRows = footer.numRows();
    footer.free();
  } finally {
    metadata.free();
  }
  expectEqual("row group count", groupRows.length, expected.groupRows.length);
  expectEqual("row groups", groupRows.join(","), expected.groupRows.join(","));
  expectEqual("row count", footerRows, expected.groupRows.reduce((sum, rows) => sum + rows, 0));

  const digest = createIncrementalRowDigest(expected.columns);
  const pacer = createGarbagePacer();
  const decodeGroup = (group: number | undefined) => decoded(
    () => tableFromIPC(readParquet(bytes, group === undefined ? null : { rowGroups: [group] }).intoIPCStream()),
    group === undefined ? "the empty file" : `row group ${group}`,
  );
  const checkColumns = (table: Table) => {
    const mismatch = parquetFieldMismatch(table.schema.fields, expected.columns);
    if (mismatch !== undefined) throw readBackFailure(mismatch);
  };
  if (groupRows.length === 0) checkColumns(decodeGroup(undefined));
  for (let group = 0; group < groupRows.length; group++) {
    const table = decodeGroup(group);
    checkColumns(table);
    let rows = 0;
    // The reader yields 1,024-row batches, so only one batch of rows is ever held as objects.
    for (const batch of table.batches) {
      const records = decoded(() => decodeParquetRows(new Table(table.schema, [batch]), readBackFailure), `row group ${group}`);
      decoded(() => digest.update(records), `row group ${group}`);
      rows += records.length;
      pacer.rowsDone(records.length);
    }
    pacer.chunkDone();
    expectEqual(`row group ${group} decoded row count`, rows, groupRows[group]);
  }
  expectEqual("content digest", digest.digest(), expected.contentSha256);
}
