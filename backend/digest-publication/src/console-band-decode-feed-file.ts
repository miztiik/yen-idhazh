/** How does a retained feed-health file recover its native rows and identities? */
import {
  RowIdentitySchema, type FileEnvelope, type RowIdentity,
} from "../../../packages/common-contracts/src/schemas/envelope.schema";
import {
  FeedHealthRowSchema, type FeedHealthRow,
} from "../../../packages/common-contracts/src/schemas/feed-health.schema";
import { PUBLISHER_IDENTITY_VERSION } from "../../../packages/common-contracts/src/version";
import {
  decodeLedgerJson, decodeParquetRows, decodeParquetTable, initializeParquetWasm,
  readLedgerParquetEnvelope,
} from "../../../packages/ledger-file-writer/src/index";

export type ConsoleBandStoredFeed = { identity: RowIdentity; row: FeedHealthRow };
export type ConsoleBandFeedFile = { envelope: FileEnvelope; rows: ConsoleBandStoredFeed[] };
const identityNames = Object.keys(RowIdentitySchema.shape);
const failure = () => new Error("Cannot decode feed-health evidence");

export async function decodeConsoleBandFeedFile(bytes: Uint8Array): Promise<ConsoleBandFeedFile> {
  let envelope: FileEnvelope;
  let cells: Record<string, unknown>[];
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x52 && bytes[3] === 0x31) {
    await initializeParquetWasm();
    envelope = readLedgerParquetEnvelope(bytes, failure);
    cells = decodeParquetRows(decodeParquetTable(bytes, failure), failure);
  } else {
    ({ envelope, rows: cells } = decodeLedgerJson(bytes));
  }
  if (envelope.row_schema_version > PUBLISHER_IDENTITY_VERSION) throw failure();
  const rows = cells.map(cell => {
    const identity = RowIdentitySchema.parse(Object.fromEntries(identityNames.map(name => [name, cell[name] ?? null])));
    const business = Object.fromEntries(Object.entries(cell).filter(([name]) =>
      name === "run_id" || !identityNames.includes(name)));
    const row = FeedHealthRowSchema.parse(business);
    if ((row.publisher_id !== null && row.version !== PUBLISHER_IDENTITY_VERSION)
      || (row.checked_at.includes(".") && row.version < "2026-10-23T18:50")) throw failure();
    return { identity, row };
  });
  return { envelope, rows };
}
