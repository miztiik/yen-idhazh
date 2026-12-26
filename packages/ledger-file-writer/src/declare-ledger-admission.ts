/** Which contracts, migration and version rule let one ledger read every layout it has ever written? */
import type { FileEnvelope, RowIdentity } from "@idhazh/common-contracts";
import type { LedgerRowContract } from "./ledger-types";
import type { LogicalField } from "./parquet/row-digest";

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
   * A stored cell the historical format refused rather than defaulted. Receives the cells after migration; false
   * refuses the row before any contract reads it.
   */
  cellsComplete?(cells: Readonly<Record<string, unknown>>): boolean;
  /**
   * Whether the decoded Parquet columns form one complete physical layout. Raw files whose schemas default omitted
   * cells use this before any row can be normalized; compact union layouts may opt into compatibility explicitly.
   */
  fileColumnsComplete?(
    columns: readonly LogicalField[], file: LedgerMigrationFile,
  ): boolean;
  /**
   * A rule only the row's own identity can decide, which replaces the contract's parse. Stored judge rows use the
   * date, run and attempt that their own file recorded as the writer context. Receives the row's cells beside the
   * identity the file stored for it, and returns the row the ledger holds or throws to refuse it.
   */
  admitRow?(cells: Readonly<Record<string, unknown>>, identity: RowIdentity): Row;
  /**
   * An admitted row must name the same day and writer as its identity cells and envelope. False refuses the file.
   */
  rowBelongs?(row: Row, identity: RowIdentity, envelope: FileEnvelope): boolean;
  /** A ledger-specific rule over the whole file's envelope and row count. False refuses the file. */
  fileBelongs?(envelope: FileEnvelope, rowCount: number): boolean;
}>;
