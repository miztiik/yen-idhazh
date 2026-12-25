/** Which five planner ledgers does the package maintain, and what does each declare? */
import { declarePlannerLedger } from "./declare-planner-ledger";
import { PLANNER_CONTRACTS } from "./registration";

/**
 * Kept apart from the whole registry so a caller that only maintains planner periods loads five declarations and not
 * the twenty-seven the other ledgers add. `LEDGER_DECLARATIONS` spreads this object, so there is one declaration each.
 */
export const PLANNER_LEDGER_DECLARATIONS = {
  "discovered-articles": declarePlannerLedger("discovered-articles", { contract: PLANNER_CONTRACTS["discovered-articles"] }),
  "selected-articles": declarePlannerLedger("selected-articles", { contract: PLANNER_CONTRACTS["selected-articles"] }),
  "rejected-articles": declarePlannerLedger("rejected-articles", { contract: PLANNER_CONTRACTS["rejected-articles"] }),
  "feed-health-state": declarePlannerLedger("feed-health-state", { contract: PLANNER_CONTRACTS["feed-health-state"] }),
  "plan-runs": declarePlannerLedger("plan-runs", { contract: PLANNER_CONTRACTS["plan-runs"] }),
} as const;
