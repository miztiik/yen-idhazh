/** Does a file standing at a period's target, which nobody named, hold exactly the rows the period's sources give? */
import type { LedgerPeriod, LedgerRowContract, StoredLedgerRow } from "../ledger-types";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { digestRows } from "../parquet/row-digest";
import { buildStoredCompactRow } from "../row-identity";
import { appendIdentityColumns, describeObjectSchema } from "../row-schema";
import { readNamedFile } from "./read-named-file";
import type { NamedFileReader } from "./read-named-file";

/** What the period's sources give: the digest its file would record, and how that file's rows are written. */
export type BuiltPeriodRows = Readonly<{
  contentSha256: string;
  rowContract: LedgerRowContract<object>;
  ledger: string;
  period: Extract<LedgerPeriod, { tier: "compact" }>;
}>;

/** The digest this writer records for these rows, or null when it would refuse to write them. */
function digestAsWritten(rows: readonly StoredLedgerRow<object>[], built: BuiltPeriodRows): string | null {
  const columns = appendIdentityColumns(describeObjectSchema(built.rowContract.schema).fields);
  try {
    return digestRows(
      rows.map(row => buildStoredCompactRow(row, built.rowContract.schema, built.ledger, built.period)), columns,
    );
  } catch {
    return null;
  }
}

/**
 * Reads the standing file, which pins it, and refuses `target-conflict` unless it holds what was built. `built` is null
 * when the sources give no row at all, which only a file of no rows matches.
 */
export async function verifyStandingTarget<Row extends object>(
  reader: NamedFileReader<Row>, path: string, built: BuiltPeriodRows | null,
): Promise<void> {
  const standing = await readNamedFile(reader, path);
  const same = built === null
    ? standing.rows.length === 0 : digestAsWritten(standing.rows, built) === built.contentSha256;
  if (!same) throw new MaintenanceRefusal("target-conflict", path);
}
