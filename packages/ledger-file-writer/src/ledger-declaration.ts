/** What does one raw-and-compact ledger declare: its key, how its rows settle, how its year file is laid out and which contracts read it? */
import type { LedgerNameSchema, PlannerLedgerName } from "@idhazh/common-contracts";
import type { z } from "zod";
import type { LedgerAdmission } from "./declare-ledger-admission";
import type { LedgerRowContract } from "./ledger-types";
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
   * the day of the file that carried it. A maintainer decides whether a row is inside a period by `identity.covers`,
   * the day the row was filed under, as Python's `_inside` does, and never by a `date` cell: a dated row's `date` is its
   * `identity.covers`, and a dateless row has nothing else.
   */
  dateless: boolean;
};

/** A ledger the door files: rows carry the identity their writer stamped, and the work unit's attempts decide first. */
export type DoorLedgerDeclaration<Row extends object> = Readonly<Declared & {
  storage: "door";
  /** What reads the ledger's history: the current contract first, then every accepted older one. */
  admission: LedgerAdmission<Row>;
  settle(files: StoredFiles<Row>, options?: SettleOptions): SettledRows<Row>;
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
