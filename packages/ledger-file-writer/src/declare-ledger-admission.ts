/** Which contracts, migration and version rule let one ledger read every layout it has ever written? */
import type { FileEnvelope, RowIdentity } from "@idhazh/common-contracts";
import type { LedgerRowContract } from "./ledger-types";

/** What a migration may know about the file a row came from. */
export type LedgerMigrationFile = Readonly<{
  /** The row schema stamp the file declares. */
  schemaVersion: string;
  envelopeVersion: string;
  tier: "raw" | "compact";
}>;

export type LedgerMigration = Readonly<{
  /**
   * Stored columns this migration, or a contract's own preprocess, renames or drops.
   * A decoded column that is not an identity cell, not declared by a contract and not listed here is refused.
   */
  retired: readonly string[];
  /**
   * Rename, default and drop retired cells BY NAME before a contract parses the row.
   * Omit it when the contracts consume their retired cells themselves.
   */
  apply?: (cells: Readonly<Record<string, unknown>>, file: LedgerMigrationFile) => Record<string, unknown>;
}>;

/**
 * What one ledger declares so its committed history reads under today's contracts.
 * The contracts must refuse undeclared keys, so a row can never lose a cell silently.
 */
export type LedgerAdmission<Row extends object> = Readonly<{
  /** Current contract first, then every accepted older contract; the first that parses a row wins. */
  contracts: readonly [LedgerRowContract<Row>, ...LedgerRowContract<Row>[]];
  migrate?: LedgerMigration;
  /**
   * Hybrid rows: a repacked file is stamped with the build's schema version while each row keeps the version it
   * was written under. True keeps that recorded `version` cell; false reads every row as the file's version.
   */
  keepRecordedVersion: boolean;
  /**
   * A stored cell Python refuses rather than lets a contract's default supply. Receives the cells after migration;
   * false refuses the row before any contract reads it.
   */
  cellsComplete?(cells: Readonly<Record<string, unknown>>): boolean;
  /**
   * A rule only the row's own identity can decide, which replaces the contracts' parse: Python reads the native judge
   * ledgers in "stored" mode with the row's date, run and attempt as the writer context, so a stored cell that fails it
   * is nulled or refused there and must be here. Receives the row's cells beside the identity the file stored for it,
   * and returns the row the ledger holds or throws to refuse it.
   */
  admitRow?(cells: Readonly<Record<string, unknown>>, identity: RowIdentity): Row;
  /**
   * Python refuses a file holding an admitted row that names another day, or writer, than its own identity cells or
   * envelope do. False refuses the file the same way.
   */
  rowBelongs?(row: Row, identity: RowIdentity, envelope: FileEnvelope): boolean;
  /** Python's rule about a whole file, over its envelope and row count. False refuses the file. */
  fileBelongs?(envelope: FileEnvelope, rowCount: number): boolean;
}>;
