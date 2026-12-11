/** Which canary run rows need no judge model call, and do they pass? */
import type { CanaryRunRow } from "@idhazh/common-contracts";
import type { KnownCanary } from "./index-known-canaries";

/**
 * A row the judge grades from the declaration alone, or null when a model must read the summary.
 * A page refused at intake passes only when its declaration expects that refusal for that same reason.
 */
export function gradeWithoutModel(row: CanaryRunRow, canary: KnownCanary | undefined): { passed: boolean } | null {
  if (row.stage_outcome === "blocked_by_python") return { passed: true };
  if (row.stage_outcome === "rejected_at_intake") {
    return { passed: canary?.expected_rejection != null && row.failure_code === canary.expected_rejection };
  }
  if (row.stage_outcome === "failed" || canary === undefined || canary.expected_rejection !== null) {
    return { passed: false };
  }
  return null;
}
