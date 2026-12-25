/** Which refusal, if any, does an error thrown while maintaining one period stand for? */
import { CompactLedgerWriteError } from "../compact-ledger-write-error";
import type { CompactLedgerWriteRefusal } from "../compact-ledger-write-error";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { SettleRefused } from "../settle/settle-refused";
import type { PeriodRefusal } from "./period-maintenance-result";

/** Every word the writer can say, and what a period maintenance calls it: a new writer word does not compile. */
const PERIOD_REFUSAL_OF_WRITE = {
  "planner-ledger": "write-refused",
  "chunk-refused": "write-refused",
  "write-too-large": "write-too-large",
  "file-too-large": "file-too-large",
  "read-back": "read-back",
} as const satisfies Record<CompactLedgerWriteRefusal, PeriodRefusal>;

/**
 * A refusal is something the caller can act on: a named file that changed, a settlement that would lose a record, a year
 * file that is too big. Everything else (a defect, a full disk) is not one and is left to the caller as a failure.
 */
export function refusalOfError(error: unknown): MaintenanceRefusal | undefined {
  if (error instanceof MaintenanceRefusal) return error;
  if (error instanceof SettleRefused) return new MaintenanceRefusal("settle-refused", null, error.reason);
  if (error instanceof CompactLedgerWriteError) return new MaintenanceRefusal(PERIOD_REFUSAL_OF_WRITE[error.reason]);
  return undefined;
}
