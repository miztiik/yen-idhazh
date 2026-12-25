/** Why does a Gardener pass stop, and what did it record instead of stopping? */
import { z } from "zod";

// Each word is declared once here, so the record row, the log line a step writes and every reader spell it the
// same way. Neither vocabulary is text the pass read (Guardrail #11).
export const GardenerFaultSchema = z.enum([
  // A code defect, or a GitHub answer that refuses the request itself; a person reads the log.
  "raised",
  // A refusal the task recognizes but cannot settle; a person acts before the task continues.
  "manual-action",
  // GitHub did not answer (429, 5xx, or a failed or timed-out connection); the next wake asks again.
  "api-unavailable",
  // A named range starts after a period that is ready before it; a person widens the range.
  "range-starts-late",
  // A raw day sits in a month the monthly mark is past that no monthly entry names; its files wait for a person.
  "no-month-to-reopen",
  // A packed file rows would settle into is unreadable or missing; a person restores it from git history.
  "packed-file-unreadable",
]);
export type GardenerFault = z.infer<typeof GardenerFaultSchema>;

export const RecoveryNoteSchema = z.enum([
  // A day with no index entry was packed again from its raw files.
  "repacked-from-raw",
  // Nothing was left to rebuild that day from, so its month lists it in `lost_days`.
  "recorded-lost",
  // Raw files landed in a closed month, so their rows were settled into the month's file and entry.
  "reopened-month",
  // A period's packed file was at its path while no index entry named it, so the pass adopted it.
  "index-rebuilt",
  // An unreadable file was moved to the ledger's set-aside folder and the period packed from the rest.
  "set-aside",
  // A day held more raw files than one period is built from; the oldest were packed, the rest carried over.
  "carried-over",
  // GitHub refused a delete (409 or 422); the member id was recorded, counted against the ceiling and passed.
  "not-deletable",
]);
export type RecoveryNote = z.infer<typeof RecoveryNoteSchema>;

// `exhausted`: the window is cleared. `ceiling`: there is more, and `resume_from` names it. `failed`: a defect
// or refusal only a person can settle, which turns the job red; a row older than `fault` says it for any error.
// `deferred`: a cause outside the code, so the job stays green and the next wake starts there.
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
