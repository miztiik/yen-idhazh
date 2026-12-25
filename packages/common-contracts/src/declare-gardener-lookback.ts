/** How many earlier periods does a Gardener declaration check when it leaves `lookback` out? */
import type { TaskPolicy, TaskWindow } from "./schemas/gardener-task.schema";

// How many earlier periods a scheduled pass also examines when its declaration names no `lookback`: seven days
// for a retention pass and two months for a compaction's first pass.
export const DEFAULT_DAY_LOOKBACK_PERIODS = 7;
export const DEFAULT_MONTH_LOOKBACK_PERIODS = 2;

// A field default cannot see `window` and a transform would fill `lookback` in the parsed output, so the
// declaration keeps null for an omitted key and this function says what null means. Both switches name
// every case and have no default branch: a new kind or unit is refused by the compiler until it is answered.
export function lookbackPeriodsOf(policy: TaskPolicy): number {
  switch (policy.kind) {
    case "retention":
      return policy.lookback ?? defaultRetentionLookback(policy.window);
    case "compaction":
      return policy.lookback ?? DEFAULT_MONTH_LOOKBACK_PERIODS;
    case "collection":
    case "history":
      return 0;
  }
}

// A task that never expires anything has no scheduled window to look back over.
function defaultRetentionLookback(window: TaskWindow): number {
  switch (window.unit) {
    case "days":
      return DEFAULT_DAY_LOOKBACK_PERIODS;
    case "forever":
      return 0;
    case "months":
      throw new Error("retention tasks use day or forever windows");
  }
}
