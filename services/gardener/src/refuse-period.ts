/** What does a compaction say of a period a step will not take, and which stop does that make? */
import type {
  CompactionStep, GardenerEventData, GardenerFault, LedgerFault, PeriodRefusalReason,
} from "@idhazh/common-contracts";
import { stopForFault, type Stop } from "./declare-compaction-stop";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { nameErrorCause } from "./name-error-cause";

export type PeriodRefused = Readonly<{
  step: CompactionStep;
  period: string;
  fault: GardenerFault;
  ledgerFault?: LedgerFault;
  // The writer's word for why it would not pack the period; a refusal of our own has none.
  reason?: PeriodRefusalReason;
  // The error that made the refusal; only its type and place are ever said.
  failure?: unknown;
}>;

/** The refusal is said once, by name, and its stop is where the step ends or goes on from. */
export function refusePeriod(emit: EmitGardenerEvent, ledger: GardenerEventData<"PeriodRefused">["ledger"], refused: PeriodRefused): Stop {
  const stop = stopForFault(refused.period, refused.fault);
  emit("PeriodRefused", {
    severity: stop.because === "failed" ? "error" : "warning",
    ledger,
    step: refused.step,
    period: refused.period,
    fault: refused.fault,
    ledger_fault: refused.ledgerFault ?? null,
    reason: refused.reason ?? null,
    ...nameErrorCause(refused.failure),
  });
  return stop;
}
