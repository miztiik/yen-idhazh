/** Accepts one validated planner period request, lists its local members and answers with a verified receipt. */
import { PlannerMaintenanceRequestSchema, PlannerMaintenanceResultSchema } from "@idhazh/common-contracts";
import type { PlannerMaintenanceFailure, PlannerMaintenanceRequest, PlannerMaintenanceResult } from "@idhazh/common-contracts";
import { captureMembers } from "./capture-planner-members";
import type { PlannerLedgerDeclaration } from "./ledger-declaration";
import { MaintenanceRefusal } from "./maintenance-refusal";
import { packPlannerPeriod } from "./pack-planner-period";
import type { PlannerPackOutcome } from "./pack-planner-period";
import { PlannerMaintenanceFailureError } from "./planner-maintenance-failure";
import { PLANNER_LEDGER_DECLARATIONS } from "./planner-ledger-declarations";

export { readMaintenanceSource } from "./pack-planner-period";

function result(request: PlannerMaintenanceRequest, outcome: PlannerPackOutcome): PlannerMaintenanceResult {
  return PlannerMaintenanceResultSchema.parse({
    version: request.version,
    ledger: request.ledger,
    period: request.period,
    covers: request.covers,
    ...outcome,
  });
}

export async function maintainPlannerPeriod(root: string, rawRequest: unknown): Promise<PlannerMaintenanceResult> {
  let stage: PlannerMaintenanceFailure["stage"] = "validate-request";
  const setStage = (value: PlannerMaintenanceFailure["stage"]) => { stage = value; };
  try {
    const request = PlannerMaintenanceRequestSchema.parse(rawRequest);
    const declaration: PlannerLedgerDeclaration<object> = PLANNER_LEDGER_DECLARATIONS[request.ledger];
    const outcome = await packPlannerPeriod(
      root,
      {
        ledger: request.ledger,
        period: request.period,
        covers: request.covers,
        registration: request.registry_entry,
        settings: request.ledger_settings,
        maxRawFiles: request.max_raw_files_per_period,
        stagingRoot: request.staging_root,
      },
      declaration,
      days => captureMembers(root, request.registry_entry, days),
      setStage,
    );
    setStage("validate-result");
    return result(request, outcome);
  } catch (error) {
    throw new PlannerMaintenanceFailureError(stage, error,
      error instanceof MaintenanceRefusal && (error.reason === "missing-local-member"
        || error.reason === "malformed-member") ? error.reason : undefined);
  }
}
