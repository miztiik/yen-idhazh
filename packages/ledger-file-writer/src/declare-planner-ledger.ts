/** How does one planner ledger's contract become its declaration, settled by the planner family's own rule? */
import type { PlannerLedgerName } from "@idhazh/common-contracts";
import type { PlannerLedgerDeclaration } from "./ledger-declaration";
import type { LedgerRowContract } from "./ledger-types";
import { plannerRowKey, settlePlannerRowsOf } from "./settle/settle-planner-rows";

export function declarePlannerLedger<Name extends PlannerLedgerName, Row extends object>(
  ledger: Name,
  input: Readonly<{ contract: LedgerRowContract<Row> }>,
): PlannerLedgerDeclaration<Row> & { readonly ledger: Name } {
  return {
    ledger,
    storage: "planner",
    key: plannerRowKey(ledger),
    yearlyLayout: "single-group",
    dateless: false,
    contract: input.contract,
    settle: settlePlannerRowsOf(ledger, input.contract),
  };
}
