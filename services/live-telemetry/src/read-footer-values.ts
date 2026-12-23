/** Which footer values does one raw or live Parquet file state, whichever kind of ledger wrote it? */
import { FOOTER_METADATA_KEYS, PLANNER_FOOTER_METADATA_KEYS } from "@idhazh/common-contracts";
import { initializeParquetWasm, readParquetFooter } from "@idhazh/ledger-file-writer";

// Door and planner footers name different keys; a reader here needs only a few of them.
const KEYS: readonly string[] = [...new Set([...FOOTER_METADATA_KEYS, ...PLANNER_FOOTER_METADATA_KEYS])];

class UnreadableFooter extends Error {}

/** Null when the bytes are not a ledger's Parquet file. */
export async function readFooterValues(bytes: Uint8Array): Promise<ReadonlyMap<string, string> | null> {
  await initializeParquetWasm();
  try {
    return readParquetFooter(bytes, KEYS, KEYS, message => new UnreadableFooter(message));
  } catch (error) {
    if (error instanceof UnreadableFooter) return null;
    throw error;
  }
}
