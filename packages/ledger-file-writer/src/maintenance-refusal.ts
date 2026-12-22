/** Why did maintaining one period stop, as one closed word and the path the caller named? */
import type { PeriodRefusal } from "./maintenance/period-maintenance-result";
import type { SettleRefusal } from "./settle/settle-refused";

/** `path` is a member the caller named, never text a file carried; `settle` is the settlement's own closed word. */
export class MaintenanceRefusal extends Error {
  constructor(
    readonly reason: PeriodRefusal,
    readonly path: string | null = null,
    readonly settle?: SettleRefusal,
  ) {
    super(reason);
  }
}
