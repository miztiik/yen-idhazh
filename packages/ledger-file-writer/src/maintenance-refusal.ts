/** Why did maintaining one period stop, as one closed word and the path the caller named? */
import type { PlannerMaintenanceResult } from "@idhazh/common-contracts";

export type PlannerRefusalReason = Extract<PlannerMaintenanceResult, { status: "refused" }>["reason"];

/** `path` is a member the caller named, never text a file carried. */
export class MaintenanceRefusal extends Error {
  constructor(readonly reason: PlannerRefusalReason, readonly path: string | null = null) {
    super(reason);
  }
}
