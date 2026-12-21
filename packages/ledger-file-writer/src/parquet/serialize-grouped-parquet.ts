/** How do Arrow batches become one Parquet file with exactly one row group per batch? */
import { Compression, Table as WasmTable, WriterPropertiesBuilder, writeParquet } from "parquet-wasm/esm";
import { Table, tableToIPC } from "apache-arrow";
import type { RecordBatch, Schema } from "apache-arrow";
import { LEDGER_PARQUET_WRITER } from "./envelope-footer";
import { collectGarbage } from "./pace-garbage-collection";
import { initializeParquetWasm } from "./wasm-serializer";

// Arrow arrays cannot be longer than this, so no chunk can ever be split by the row cap.
const MAXIMUM_ROWS_PER_GROUP = 2 ** 31 - 1;
// parquet-wasm closes a row group after a batch once the buffered bytes reach this, so 1 closes after every batch.
const CLOSE_GROUP_AFTER_EVERY_BATCH_BYTES = 1;

function toParquetCompression(compression: "snappy" | "zstd" | "none"): Compression {
  switch (compression) {
    case "snappy": return Compression.SNAPPY;
    case "zstd": return Compression.ZSTD;
    case "none": return Compression.UNCOMPRESSED;
  }
}

// The batches become IPC bytes and are released before the engine copies the bytes in, so the JS batches, the
// IPC bytes and the engine's copy are never all alive at once.
function copyIntoEngine(schema: Schema, batches: RecordBatch[]): WasmTable {
  const ipc = tableToIPC(new Table(schema, batches), "stream");
  batches.length = 0;
  collectGarbage();
  return WasmTable.fromIPCStream(ipc);
}

/** Takes ownership of `batches`: the array is emptied once its rows are IPC bytes. */
export async function serializeGroupedParquet(
  schema: Schema,
  batches: RecordBatch[],
  metadata: Map<string, string>,
  compression: "snappy" | "zstd" | "none",
): Promise<Uint8Array> {
  await initializeParquetWasm();
  const properties = new WriterPropertiesBuilder()
    .setCompression(toParquetCompression(compression))
    .setKeyValueMetadata(metadata)
    .setCreatedBy(LEDGER_PARQUET_WRITER)
    .setMaxRowGroupBytes(CLOSE_GROUP_AFTER_EVERY_BATCH_BYTES)
    .setMaxRowGroupSize(MAXIMUM_ROWS_PER_GROUP)
    .build();
  const wasmTable = copyIntoEngine(schema, batches);
  collectGarbage();
  return writeParquet(wasmTable, properties);
}
