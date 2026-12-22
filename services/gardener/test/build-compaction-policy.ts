/** Which compaction declaration do the decision tests hand a decision, read through the real contract? */
import { CompactionPolicySchema } from "@idhazh/common-contracts";
import type { CompactionPolicy } from "@idhazh/common-contracts";
import { isServedCompactionPolicy } from "../src/declare-served-compaction-policy";
import type { ServedCompactionPolicy } from "../src/declare-served-compaction-policy";

// The knobs the Python packing tests start from: a day waits one whole day and a month 45, eight periods a step,
// no year packed and no year expired. A test changes only the keys it is about.
const BASE = {
  kind: "compaction", lifecycle_status: "active", window: { unit: "forever" }, dry_run: false, max_deletes_per_run: null,
  owns: ["state/raw/visual-prunes", "state/compact/visual-prunes"], ledger: "visual-prunes", daily_keep_days: 45,
  monthly_window: { unit: "forever" }, month_deletes_dry_run: false, monthly_keep_days: null, yearly_keep_months: null,
  yearly_prune_enable: false, max_periods_per_run: 8, max_raw_files_per_period: 2000, compact_after_days: 1, prune_refusal: null,
} as const satisfies Record<string, unknown>;

/** The smallest waits the contract allows that pack years: a month closes 31 days after it ends and a year 63 days after. */
export const PACKS_YEARS = { daily_keep_days: 31, monthly_keep_days: 63 } as const;

/** A compaction declaration, whichever monthly window it names, with these keys changed. */
export function parseCompactionPolicy(changes: Record<string, unknown> = {}): CompactionPolicy {
  return CompactionPolicySchema.parse({ ...BASE, ...changes });
}

/** A compaction declaration whose monthly window keeps every month, with these keys changed. */
export function buildCompactionPolicy(changes: Record<string, unknown> = {}): ServedCompactionPolicy {
  const policy = parseCompactionPolicy(changes);
  if (!isServedCompactionPolicy(policy)) throw new Error("a test declaration keeps every month");
  return policy;
}
