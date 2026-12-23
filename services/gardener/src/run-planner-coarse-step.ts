/** Which months or years does one planner month or year step take, oldest first, and where does it stop short? */
import type { PeriodsChosen } from "./choose-compaction-periods";
import { collectDecodedGarbage } from "./collect-decoded-garbage";
import { stopAtCeiling, type Stop } from "./declare-compaction-stop";
import { monthsBetween, shiftYear } from "./name-utc-periods";
import { refusePeriod } from "./refuse-period";
import type { CoarseStepDone } from "./run-month-step";
import { takePlannerPeriod, type PlannerStep } from "./take-planner-period";

const yearsBetween = (first: string, last: string): string[] =>
  Array.from({ length: Number(last) - Number(first) + 1 }, (_unused, offset) => shiftYear(first, offset));

async function takeCoarsePeriods(
  step: PlannerStep, period: "monthly" | "yearly", choice: PeriodsChosen["months"],
  periodsOf: (first: string, last: string) => readonly string[],
): Promise<CoarseStepDone> {
  const { policy, emit } = step;
  // A named range leaves out a period that is due before any period it names, so a person must widen the range.
  if (choice.stopped_because === "deferred" && choice.resume_from !== null) {
    const name = period === "monthly" ? "close-months" : "pack-years";
    const stop = refusePeriod(emit, policy.ledger, { step: name, period: choice.resume_from, fault: "range-starts-late" });
    return { stops: [stop], listing: step.listing };
  }
  let listing = step.listing;
  if (choice.first === null || choice.last === null) return { stops: [], listing };
  const stops: Stop[] = [];
  for (const covers of periodsOf(choice.first, choice.last)) {
    const outcome = await takePlannerPeriod({ ...step, listing }, { period, covers, reopened: false });
    listing = outcome.listing;
    collectDecodedGarbage();
    if (outcome.stop !== null) {
      stops.push(outcome.stop);
      if (outcome.stop.fault !== null || outcome.stop.because === "ceiling") return { stops, listing };
    }
  }
  if (choice.stopped_because === "ceiling" && choice.resume_from !== null) stops.push(stopAtCeiling(choice.resume_from));
  return { stops, listing };
}

export function runPlannerMonthStep(step: PlannerStep): Promise<CoarseStepDone> {
  return takeCoarsePeriods(step, "monthly", step.chosen.months, monthsBetween);
}

export async function runPlannerYearStep(step: PlannerStep): Promise<CoarseStepDone> {
  const choice = step.chosen.years;
  return choice === null ? { stops: [], listing: step.listing } : takeCoarsePeriods(step, "yearly", choice, yearsBetween);
}
