/** How many rows does one Parquet file's footer say it holds? */
import { readMetadata } from "parquet-wasm/esm";
import { initializeParquetWasm } from "./wasm-serializer";

/** Read from the footer alone, so no row group is decoded. The caller has already checked the bytes are a Parquet file. */
export async function countParquetRows(bytes: Uint8Array): Promise<number> {
  await initializeParquetWasm();
  const metadata = readMetadata(bytes);
  try {
    const footer = metadata.fileMetadata();
    try {
      return footer.numRows();
    } finally {
      footer.free();
    }
  } finally {
    metadata.free();
  }
}
