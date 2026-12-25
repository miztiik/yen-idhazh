/** What does a settlement take, what does it hand back, and how is one declared for a ledger? */
import type { RowIdentity } from "@idhazh/common-contracts";
import type { StoredLedgerRow } from "../ledger-types";

/** Every file of one period, oldest first; a compact file comes before the raw files of its day. */
export type StoredFiles<Row extends object> = readonly (readonly StoredLedgerRow<Row>[])[];

/** A cell only the dropped row filled: a settlement keeps whole rows, so that cell went with it. */
export type DroppedCellNotice = Readonly<{ key: readonly string[]; cell: string }>;

/** A preference that could not read a row. The kept row stayed; this says why nobody was asked to choose. */
export type UnreadablePreferenceNotice = Readonly<{ key: readonly string[]; reason: string }>;

/** Notices are values: Python logged them, and a library returns them for its caller to log. */
export type SettledRows<Row extends object> = Readonly<{
  /** The current rows in the order Python's `settle_rows` returns them. */
  rows: readonly StoredLedgerRow<Row>[];
  droppedCells: readonly DroppedCellNotice[];
  unreadablePreferences: readonly UnreadablePreferenceNotice[];
}>;

export type SettleOptions = Readonly<{
  /**
   * Refuse a settlement that would discard a historical reading. Only the host ledger has history to preserve and
   * every other strategy ignores it, as Python's does. The compaction asks for it; a reader of current rows does not.
   */
  preserveHistory?: boolean;
}>;

export type SettleStrategy<Row extends object> = (files: StoredFiles<Row>, options?: SettleOptions) => SettledRows<Row>;

/** What a rule needs to know about the ledger it settles. */
export type DeclaredKey = Readonly<{ ledger: RowIdentity["ledger"]; key: readonly string[] }>;

/** How the rows of one ledger settle, before it is bound to that ledger's name and key. */
export type SettleRule<Row extends object> = (declared: DeclaredKey) => SettleStrategy<Row>;

/** The later row replaces the kept one, the kept one stays, or the rule could not read a row and the kept one stays. */
export type PreferenceVerdict =
  | Readonly<{ winner: "later" | "kept" }>
  | Readonly<{ winner: "kept"; unreadable: string }>;

/** Which of two rows holding one key survives? Python: "True means the later row replaces the one already kept". */
export type Preference<Row extends object> = (later: Row, kept: Row) => PreferenceVerdict;
