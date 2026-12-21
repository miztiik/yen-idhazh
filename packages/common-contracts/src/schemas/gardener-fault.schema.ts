/** Why does a Gardener pass stop, and what did it record instead of stopping? */
import { z } from "zod";

// These words are persisted in the Gardener's record row, so the Pydantic models in
// `backend/idhazh/contracts/gardener_fault.py` and `collection_prune.py` stay the authority
// and `test_gardener_typescript_bindings.py` holds this copy to them.
export const GardenerFaultSchema = z.enum([
  "raised", "manual-action", "api-unavailable", "range-starts-late", "no-month-to-reopen", "packed-file-unreadable",
]);
export type GardenerFault = z.infer<typeof GardenerFaultSchema>;

export const RecoveryNoteSchema = z.enum([
  "repacked-from-raw", "recorded-lost", "reopened-month", "index-rebuilt", "set-aside", "carried-over", "not-deletable",
]);
export type RecoveryNote = z.infer<typeof RecoveryNoteSchema>;

export const StopReasonSchema = z.enum(["exhausted", "ceiling", "failed", "deferred"]);
export type StopReason = z.infer<typeof StopReasonSchema>;

// A code defect or a named refusal only a person can settle fails the pass; every other fault
// is retried by a later wake. The table is total: a new fault word does not compile until it
// names its stop.
const STOP_FOR = {
  raised: "failed",
  "manual-action": "failed",
  "api-unavailable": "deferred",
  "range-starts-late": "deferred",
  "no-month-to-reopen": "deferred",
  "packed-file-unreadable": "deferred",
} as const satisfies Record<GardenerFault, StopReason>;

export function stopFor(fault: GardenerFault): StopReason {
  return STOP_FOR[fault];
}
