/** Why did a settlement refuse the rows it was given? */
import type { RowIdentity } from "@idhazh/common-contracts";

export const SETTLE_REFUSALS = [
  "foreign-ledger-row",
  "unusable-key-cell",
  "conflicting-observations",
  "conflicting-harvest-receipt",
  "incomplete-host-identity",
  "host-history-discarded",
] as const;
export type SettleRefusal = (typeof SETTLE_REFUSALS)[number];

/**
 * `reason` is one closed word and `ledger` a registered ledger name. `facts` hold key cell names and the identifiers a
 * contract validates (a day, a run, an attempt, a revision), never free text from a row (Guardrail #11).
 */
export class SettleRefused extends Error {
  override readonly name = "SettleRefused";

  constructor(
    readonly reason: SettleRefusal,
    readonly ledger: RowIdentity["ledger"],
    readonly facts: readonly string[] = [],
    options?: ErrorOptions,
  ) {
    super(`${reason}: ${ledger}${facts.length === 0 ? "" : ` (${facts.join("; ")})`}`, options);
  }
}
