/** Does one window, or a compaction's periods, keep every day another window asks for? */
import type { CompactionPolicy, RetentionPolicy, TaskWindow } from "@idhazh/common-contracts";
import { daysInMonthRun } from "./measure-month-spans";

type FiniteWindow = Extract<TaskWindow, { unit: "days" | "months" }>;

// A yearly expiry is counted in months and read in days, and no month holds fewer than this.
const FEWEST_DAYS_IN_A_MONTH = 28;

// Days against months is compared where it is hardest to pass, so no answer depends on the day it is asked.
const fewestDays = (window: FiniteWindow): number => window.unit === "days" ? window.value : daysInMonthRun(window.value).fewest;
const mostDays = (window: FiniteWindow): number => window.unit === "days" ? window.value : daysInMonthRun(window.value).most;

export const sameWindow = (left: TaskWindow, right: TaskWindow): boolean =>
  left.unit === right.unit && ("value" in left ? left.value : null) === ("value" in right ? right.value : null);

/** Whether `kept` keeps at least as far back as `needed`. */
export function reaches(kept: TaskWindow, needed: TaskWindow): boolean {
  if (needed.unit === "forever") return kept.unit === "forever";
  if (kept.unit === "forever") return true;
  return kept.unit === needed.unit ? kept.value >= needed.value : fewestDays(kept) >= mostDays(needed);
}

/** Whether `longer` keeps strictly further back than `shorter`. */
export function outlives(longer: TaskWindow, shorter: TaskWindow): boolean {
  if (longer.unit === "forever") return shorter.unit !== "forever";
  if (shorter.unit === "forever") return false;
  return longer.unit === shorter.unit ? longer.value > shorter.value : fewestDays(longer) > mostDays(shorter);
}

/** The days a compaction's periods are sure to reach back, or null when nothing expires. */
export function compactionReachDays(policy: CompactionPolicy): number | null {
  if (policy.yearly_prune_enable && policy.yearly_keep_months !== null) {
    return policy.yearly_keep_months * FEWEST_DAYS_IN_A_MONTH;
  }
  // A month is absorbed `daily_keep_days` after it ends, and its file lives `monthly_window` after that.
  return policy.monthly_window.unit === "forever" ? null : policy.daily_keep_days + fewestDays(policy.monthly_window);
}

/** Whether a compaction keeps every day `needed` asks for; a count of months is compared with a yearly expiry's own. */
export function compactionReaches(policy: CompactionPolicy, needed: TaskWindow): boolean {
  if (policy.yearly_prune_enable && policy.yearly_keep_months !== null && needed.unit === "months") {
    return policy.yearly_keep_months >= needed.value;
  }
  const reach = compactionReachDays(policy);
  return reach === null || (needed.unit !== "forever" && reach >= mostDays(needed));
}

/** Whether the declaration that governs a ledger keeps every day `needed` asks for. */
export function keeps(policy: RetentionPolicy | CompactionPolicy, needed: TaskWindow): boolean {
  return policy.kind === "compaction" ? compactionReaches(policy, needed) : reaches(policy.window, needed);
}
