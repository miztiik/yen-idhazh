/** How does a day-metrics input file recover its typed rows and original identities? */
import { RowIdentitySchema } from "@idhazh/common-contracts";
import type { FileEnvelope, RowIdentity } from "@idhazh/common-contracts";
import { EVAL_ROW_VERSION, EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import {
  decodeLedgerJson, decodeParquetRows, decodeParquetTable, initializeParquetWasm,
  readLedgerParquetEnvelope,
} from "@idhazh/ledger-file-writer";

export type DayMetricsLedger = "summary-quality-evals" | "item-health";
export type MetricsRow = EvalRow | ItemHealthRow;
export type StoredMetricsRow = { identity: RowIdentity; row: MetricsRow };
export type MetricsFile = { envelope: FileEnvelope; rows: StoredMetricsRow[] };

const identityNames = Object.keys(RowIdentitySchema.shape);
const failure = () => new Error("ledger file cannot be decoded");

export async function decodeDayMetricsLedgerFile(bytes: Uint8Array, ledger: DayMetricsLedger): Promise<MetricsFile> {
  let envelope: FileEnvelope;
  let cells: Record<string, unknown>[];
  // These two Python-owned ledgers do not verify content digests on read.
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x52 && bytes[3] === 0x31) {
    await initializeParquetWasm();
    envelope = readLedgerParquetEnvelope(bytes, failure);
    cells = decodeParquetRows(decodeParquetTable(bytes, failure), failure);
  } else {
    ({ envelope, rows: cells } = decodeLedgerJson(bytes));
  }
  const version = ledger === "item-health" ? ITEM_HEALTH_ROW_VERSION : EVAL_ROW_VERSION;
  if (envelope.row_schema_version > version) throw failure();
  const rows = cells.map(cell => {
    const identity = RowIdentitySchema.parse(Object.fromEntries(identityNames.map(name => [name, cell[name] ?? null])));
    // run_id belongs to both business rows; other identity columns are not business data.
    const business = Object.fromEntries(Object.entries(cell).filter(([name]) => name === "run_id" || !identityNames.includes(name)));
    const row = ledger === "item-health" ? ItemHealthRowSchema.parse(business) : EvalRowSchema.parse(business);
    return { identity, row };
  });
  return { envelope, rows };
}
