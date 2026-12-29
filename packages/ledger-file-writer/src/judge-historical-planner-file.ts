/** Is a planner file written with an older row version, which full-row readers leave where it is? */
import { PLANNER_ENVELOPE_VERSION } from "@idhazh/common-contracts";
import type { PlannerLedgerName } from "@idhazh/common-contracts";
import type { LedgerRowContract } from "./ledger-types";
import { PlannerUnsupportedFormatError, readPlannerParquet } from "./read-planner-file";

/** Any other reading fault answers false, so the caller's own reader reports it. */
export async function isHistoricalPlannerFile<T extends object>(
  path: string, ledger: PlannerLedgerName, contract: LedgerRowContract<T>,
): Promise<boolean> {
  try {
    await readPlannerParquet(path, ledger, contract);
  } catch (error) {
    return error instanceof PlannerUnsupportedFormatError
      && error.envelopeVersion === PLANNER_ENVELOPE_VERSION
      && error.rowSchemaVersion < contract.schemaVersion;
  }
  return false;
}
