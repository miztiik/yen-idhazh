/** What does one raw-and-compact ledger declare: its key, how its rows settle, how its year file is laid out and which contracts read it? */
import type { FileEnvelope, LedgerNameSchema, PlannerLedgerName } from "@idhazh/common-contracts";
import type { z } from "zod";
import type { LedgerAdmission } from "./declare-ledger-admission";
import type { LedgerRowContract, StoredLedgerRow } from "./ledger-types";
import type { SettleOptions, SettledRows, StoredFiles } from "./settle/settled-rows";

type LedgerName = z.infer<typeof LedgerNameSchema>;

/** The ledgers `config/ledgers.json` registers with another grain: a tree, a day file and a tree. The Gardener packs none of them. */
export const OTHER_GRAIN_LEDGERS = ["traces", "day-metrics", "digest-fragments"] as const;

export type RawAndCompactLedgerName = Exclude<LedgerName, (typeof OTHER_GRAIN_LEDGERS)[number]>;
export type DoorLedgerName = Exclude<RawAndCompactLedgerName, PlannerLedgerName>;

/**
 * A year file is one row group for the planner ledgers, so their bytes do not change, and one row group per month for
 * every other ledger, because the Data explorer reads a year file by byte range and skips months by their statistics.
 */
export type YearlyLayout = "single-group" | "month-groups";

type Declared = {
  ledger: RawAndCompactLedgerName;
  /** The business-key columns in Python's order: two rows holding one key are one record. */
  key: readonly string[];
  yearlyLayout: YearlyLayout;
  /**
   * True for a row with no `date` cell (`seen`, `published`, `feed-retirements`, `holdout-pairs`), which is filed under
   * the day of the file that carried it. Maintenance decides whether a row is inside a period by `identity.covers`,
   * the day the row was filed under, as Python's `_inside` does, and never by a `date` cell: a dated row's `date` is its
   * `identity.covers`, and a dateless row has nothing else.
   */
  dateless: boolean;
};

/** What one packed file says of itself without a row read: its envelope, its own column names and how many rows it holds. */
export type PackedFileFacts = Readonly<{ envelope: FileEnvelope; columns: readonly string[]; rows: number }>;

/**
 * What a compaction does with a file of a ledger that its reader refuses. `set-aside` moves the file under the ledger's
 * set-aside folder, counts it, and packs the rest. `refuse` leaves every file where it is and stops that period: a host
 * fingerprint file is evidence of a machine, so an unreadable one stays until a person has looked at it.
 */
export type UnreadablePolicy = "set-aside" | "refuse";

/**
 * For a ledger whose compact file may hold several generations of row in one layout (the host fingerprints): the
 * contract a file is written under, chosen from everything the file will hold before its first row group is written, so
 * a ledger that declares one is read whole before it is packed. A day or a month chooses from its rows, a year from the
 * footers of its month files. Refusing rows that cannot be written without losing a cell is part of the choice.
 */
export type UnionLayout<Row extends object> = Readonly<{
  choose(input: Readonly<{
    period: "daily" | "monthly" | "yearly";
    rows: readonly StoredLedgerRow<Row>[];
    files: readonly PackedFileFacts[];
  }>): LedgerRowContract<object>;
  /** The contract for a file rebuilt from the rows it keeps, of any period: the rows alone say what it must hold. */
  chooseForRows(rows: readonly StoredLedgerRow<Row>[]): LedgerRowContract<object>;
}>;

/** A ledger the door files: rows carry the identity their writer stamped, and the work unit's attempts decide first. */
export type DoorLedgerDeclaration<Row extends object> = Readonly<Declared & {
  storage: "door";
  /** What reads the ledger's history: the current contract first, then every accepted older one. */
  admission: LedgerAdmission<Row>;
  settle(files: StoredFiles<Row>, options?: SettleOptions): SettledRows<Row>;
  /** Only a ledger whose files mix generations of row declares one; every other file takes the current contract's columns. */
  unionLayout?: UnionLayout<Row>;
  /** What a compaction does with a file of this ledger that it cannot read. */
  unreadable: UnreadablePolicy;
}>;

/** A planner ledger: its files carry no row identity, so its rows are bare and its own rule settles them. */
export type PlannerLedgerDeclaration<Row extends object> = Readonly<Declared & {
  storage: "planner";
  contract: LedgerRowContract<Row>;
  settle(files: readonly (readonly Row[])[]): readonly Row[];
}>;

export type LedgerDeclaration<Row extends object> = DoorLedgerDeclaration<Row> | PlannerLedgerDeclaration<Row>;

/** Every raw-and-compact ledger and nothing else: a missing or an extra entry does not compile. */
export type LedgerDeclarations = {
  readonly [Name in RawAndCompactLedgerName]: LedgerDeclaration<object> & { readonly ledger: Name };
};
