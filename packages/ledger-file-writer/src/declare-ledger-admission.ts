/** Which contracts, migration and version rule let one ledger read every layout it has ever written? */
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
}>;
