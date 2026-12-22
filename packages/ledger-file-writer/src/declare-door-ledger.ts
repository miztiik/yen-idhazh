/** How do one door ledger's key, settle rule and admission become its declaration? */
import type { LedgerAdmission } from "./declare-ledger-admission";
import type { DoorLedgerDeclaration, DoorLedgerName, UnionLayout } from "./ledger-declaration";
import type { SettleRule } from "./settle/settled-rows";

/** The rule is bound to the ledger's name and key here, so the key a strategy settles by is the key the declaration states. */
export function declareDoorLedger<Name extends DoorLedgerName, Row extends object>(
  ledger: Name,
  input: Readonly<{
    key: readonly NoInfer<keyof Row & string>[];
    // The row type comes from the admission alone: a rule is generic and would otherwise pull it to its own bound.
    rule: NoInfer<SettleRule<Row>>;
    admission: LedgerAdmission<Row>;
    /** Say so only for a row with no `date` cell. */
    dateless?: true;
    /** Say so only for a ledger whose compact file mixes generations of row in one layout. */
    unionLayout?: UnionLayout<Row>;
  }>,
): DoorLedgerDeclaration<Row> & { readonly ledger: Name } {
  return {
    ledger,
    storage: "door",
    key: input.key,
    yearlyLayout: "month-groups",
    dateless: input.dateless === true,
    admission: input.admission,
    settle: input.rule({ ledger, key: input.key }),
    ...(input.unionLayout === undefined ? {} : { unionLayout: input.unionLayout }),
  };
}
