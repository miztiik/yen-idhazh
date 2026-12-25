/** Which idle word ends a compaction pass that took nothing? */
import type { TaskOutcome } from "@idhazh/common-contracts";
import type { PeriodsChosen } from "./choose-compaction-periods";

/**
 * A range a person named answers first: a first day run with a range looks only inside it, so its `none` cannot tell
 * an empty ledger from an empty range, and `outside-range` is true of both. Otherwise a ledger whose every step has
 * nothing to start from is `empty`, and any other is `not-due`.
 */
export function nameIdleOutcome(chosen: Pick<PeriodsChosen, "operator_range" | "drops" | "years" | "months" | "days">): TaskOutcome {
  if (chosen.operator_range !== null) return "outside-range";
  const steps = [chosen.drops, chosen.years, chosen.months, chosen.days];
  return steps.every(step => step === null || step.start === "none") ? "empty" : "not-due";
}
