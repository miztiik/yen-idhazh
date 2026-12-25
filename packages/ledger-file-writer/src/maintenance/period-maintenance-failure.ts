/** Which stage of maintaining one period failed without a closed refusal, in words that quote nothing? */

export const MAINTENANCE_STAGES = [
  "name-sources", "inspect-sources", "read-sources", "settle-rows", "write-compact", "verify-output",
  "verify-sources-after-write",
] as const;
export type MaintenanceStage = (typeof MAINTENANCE_STAGES)[number];

export const MAINTENANCE_FAILURE_CODES = ["permission-denied", "no-space", "io-error", "unexpected-error"] as const;
export type MaintenanceFailureCode = (typeof MAINTENANCE_FAILURE_CODES)[number];

export function failureCodeOf(error: unknown): MaintenanceFailureCode {
  if (error instanceof Error && "code" in error) {
    switch (error.code) {
      case "EACCES": case "EPERM": return "permission-denied";
      case "ENOSPC": return "no-space";
      case "EIO": return "io-error";
    }
  }
  return "unexpected-error";
}

/**
 * A defect or a failing disk, never a refusal: the message names the stage and the code only, because the cause's text
 * can carry a row, a path or what a Parquet library printed. The cause stays on `cause` for whoever debugs it.
 */
export class PeriodMaintenanceFailure extends Error {
  override readonly name = "PeriodMaintenanceFailure";
  readonly code: MaintenanceFailureCode;

  constructor(readonly stage: MaintenanceStage, cause: unknown) {
    const code = failureCodeOf(cause);
    super(`ledger period maintenance failed at ${stage}: ${code}`, { cause });
    this.code = code;
  }
}
