/** Which is the newest UTC day a compaction may pack on a wake? */
import type { CompactionPolicy } from "@idhazh/common-contracts";
import { newestEligible } from "./decide-period-eligibility";
import { startOfUtcDay } from "./name-utc-periods";

/** The newest UTC day at least `compact_after_days` whole days past its end, counted from 00:00 UTC on `today`. */
export function newestDueDay(policy: Pick<CompactionPolicy, "compact_after_days">, today: string): string {
  return newestEligible({ now: startOfUtcDay(today), afterDays: policy.compact_after_days });
}
