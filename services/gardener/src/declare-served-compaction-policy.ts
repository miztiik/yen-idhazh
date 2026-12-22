/** Which compaction declarations are the compaction decisions made for? */
import type { CompactionPolicy } from "@idhazh/common-contracts";

// A monthly window that drops months is not served: every committed declaration sets `monthly_keep_days`, which the
// contract only allows beside a window that keeps every month, so the drop steps, the keep line and the keep-line
// start of a first day run can never run. The decisions have no code for them, so a declaration with such a window
// must be refused where the task is bound, and the type below is what the compiler holds every decision to.
export type ServedCompactionPolicy = CompactionPolicy & Readonly<{ monthly_window: Readonly<{ unit: "forever" }> }>;

/** Whether the declaration's monthly window keeps every month, so the decisions may be made for it. */
export function isServedCompactionPolicy(policy: CompactionPolicy): policy is ServedCompactionPolicy {
  return policy.monthly_window.unit === "forever";
}
